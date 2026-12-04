import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { Readable } from "node:stream";
import { cloudConfig } from "../server/whatsapp/protocol.js";
import { createWhatsAppCloud } from "../server/whatsapp/index.js";
import { createWhatsAppSender } from "../server/whatsapp/sender.js";
import { telnyxPublicKey, validTelnyxSignature, normalizeTelnyxEvents, TELNYX_WEBHOOK_PATH, telnyxKeys } from "../server/whatsapp/telnyx.js";

const keys=generateKeyPairSync("ed25519");
const publicKey=keys.publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("base64");
const now=Date.now(),timestamp=String(Math.floor(now/1000));
const config=cloudConfig({WHATSAPP_CLOUD_ENABLED:"true",WHATSAPP_SEND_ENABLED:"true",TELNYX_API_KEY:"synthetic-telnyx-key",
  TELNYX_PUBLIC_KEY:publicKey,TELNYX_WHATSAPP_FROM:"+96510000000",SESSION_SECRET:"synthetic-session-key",
  TELNYX_MESSAGING_PROFILE_ID:"40000000-0000-4000-8000-000000000001"});
const contact="96510000001";
const envelope=(eventType="message.received",overrides={})=>({data:{id:"synthetic-event",event_type:eventType,occurred_at:new Date(now).toISOString(),payload:{
  id:"synthetic-message",type:"WHATSAPP",direction:eventType==="message.received"?"inbound":"outbound",
  from:{phone_number:eventType==="message.received"?`+${contact}`:config.telnyxFrom},
  to:eventType==="message.received"?config.telnyxFrom:`+${contact}`,
  body:{type:"text",text:{body:"نص Hello"}} ,...overrides}}});
const signed=(raw,stamp=timestamp)=>sign(null,Buffer.concat([Buffer.from(`${stamp}|`),raw]),keys.privateKey).toString("base64");
const fakeStore=overrides=>({hasOptIn:async()=>true,hasReplyWindow:async()=>true,beginOutbound:async()=>"synthetic-outbound",
  finishOutbound:async()=>{},...overrides});

test("operator public key is exactly 32 bytes; malformed public keys fail closed",()=>{
  assert.ok(telnyxPublicKey("c9nspCQ9AfXywXYL+WxVdFMvPdS/EZ5TaO3liICjhnk="));
  for(const value of ["",null,"x".repeat(44),Buffer.alloc(31).toString("base64"),publicKey+"\n"])assert.equal(telnyxPublicKey(value),null);
});
test("raw-byte Ed25519 verification includes timestamp, UTF-8, and the pipe separator",()=>{
  const raw=Buffer.from(JSON.stringify(envelope()));
  assert.equal(validTelnyxSignature(raw,signed(raw),timestamp,publicKey,now),true);
  assert.equal(validTelnyxSignature(Buffer.concat([raw,Buffer.from(" ")]),signed(raw),timestamp,publicKey,now),false);
  assert.equal(validTelnyxSignature(raw,signed(raw),String(Number(timestamp)+1),publicKey,now),false);
  for(const value of ["",null,"bad","A".repeat(86)+"=="])assert.equal(validTelnyxSignature(raw,value,timestamp,publicKey,now),false);
});
test("old and future signatures outside five minutes are rejected even when cryptographically valid",()=>{
  const raw=Buffer.from("{}");
  for(const offset of [-301,301]){
    const stamp=String(Math.floor(now/1000)+offset);
    assert.equal(validTelnyxSignature(raw,signed(raw,stamp),stamp,publicKey,now),false);
  }
  assert.equal(validTelnyxSignature(raw,signed(raw),"NaN",publicKey,now),false);
});
test("Telnyx selection never silently falls back to Meta when its key is missing",()=>{
  const chosen=cloudConfig({TELNYX_WHATSAPP_FROM:config.telnyxFrom,WHATSAPP_TOKEN:"synthetic-meta-token"});
  assert.equal(chosen.provider,"telnyx");
  assert.equal(cloudConfig({WHATSAPP_TOKEN:"synthetic-meta-token"}).provider,"meta");
});
test("received messages use the message ID, not retry/event IDs, for stable dedup",()=>{
  const payload=envelope(),event=normalizeTelnyxEvents(payload,config,now)[0];
  assert.equal(event.message.direction,"in");assert.equal(event.message.waId,contact);
  assert.equal(event.message.messageId,"synthetic-message");assert.equal(event.message.text,"نص Hello");
  assert.deepEqual(event.message.raw,payload);assert.equal(event.kind,"incoming");
  payload.data.id="different-delivery";payload.meta={attempt:2};
  assert.equal(normalizeTelnyxEvents(payload,config,now)[0].archiveKey,event.archiveKey);
  assert.equal(normalizeTelnyxEvents(payload,{...config,ledgerSecret:"rotated"},now)[0].archiveKey,event.archiveKey);
  const {message,...metadata}=event;
  assert.ok(!JSON.stringify(metadata).includes(contact));assert.ok(!JSON.stringify(metadata).includes("نص Hello"));
});
test("echoes are outbound and cannot queue Slack or establish an inbound reply window",()=>{
  const event=normalizeTelnyxEvents(envelope("message.echo",{origin:"whatsapp_business_app"}),config,now)[0];
  assert.equal(event.kind,"echo");assert.equal(event.message.direction,"out");
  assert.equal(event.message.status,"echo");assert.equal(event.message.text,"نص Hello");
});
test("statuses preserve raw values and failures map only to the legacy ledger's supported state",()=>{
  const e=envelope("message.finalized",{to:[{phone_number:`+${contact}`,status:"delivery_failed"}]});
  const event=normalizeTelnyxEvents(e,config,now)[0];
  assert.equal(event.kind,"status");assert.equal(event.status,"failed");
  assert.equal(event.message.status,"delivery_failed");assert.equal(event.message.text,null);
  assert.equal(event.message.direction,"out");
  e.data.payload.to[0].status="future_status";
  assert.equal(normalizeTelnyxEvents(e,config,now)[0].message.status,"future_status");
});
test("SMS, wrong numbers and inconsistent directions cannot create WhatsApp alerts",()=>{
  for(const p of [envelope("message.received",{type:"SMS"}),envelope("message.received",{to:"+96519999999"}),
    envelope("message.echo",{from:{phone_number:"+96519999999"}}),envelope("message.received",{direction:"outbound"})])
    assert.deepEqual(normalizeTelnyxEvents(p,config,now),[]);
  assert.deepEqual(normalizeTelnyxEvents({data:{event_type:"whatsapp.account.update"}},config,now),[]);
  assert.throws(()=>normalizeTelnyxEvents(null,config,now),/invalid_payload/);
});
test("non-text inbound media is archived, not fabricated into a Slack text",()=>{
  const event=normalizeTelnyxEvents(envelope("message.received",{body:{type:"image",image:{id:"synthetic-media"}}}),config,now)[0];
  assert.equal(event.message.type,"image");assert.equal(event.message.text,null);
});
test("handler authenticates before persistence, awaits commit but not Slack/network delivery",async()=>{
  const stored=[];let committed=false;
  const service=createWhatsAppCloud(null,{config,store:{record:async events=>{await Promise.resolve();stored.push(...events);committed=true;}}});
  const raw=Buffer.from(JSON.stringify(envelope()));
  async function invoke(signature=signed(raw),stamp=timestamp){
    const req=Readable.from([raw]);req.method="POST";
    req.headers={"content-type":"application/json","telnyx-signature-ed25519":signature,"telnyx-timestamp":stamp};
    const res={writeHead(status){this.status=status;},end(body){this.body=JSON.parse(body);if(this.status===200)assert.equal(committed,true);}};
    await service.handleTelnyxWebhook(req,res,new URL(TELNYX_WEBHOOK_PATH,"https://example.invalid"));return res;
  }
  assert.equal((await invoke("bad")).status,401);assert.equal(stored.length,0);
  const response=await invoke();assert.equal(response.status,200);assert.deepEqual(response.body,{received:true});
  assert.equal(stored.length,1);assert.ok(!JSON.stringify(response).includes(contact));
  await service.stopAlerts();
});
test("Telnyx sends use its documented endpoint, E.164 addressing, payload and response ID, never Meta",async()=>{
  const requests=[],archived=[];
  const sender=createWhatsAppSender({config,store:fakeStore({beginOutbound:async payload=>{archived.push(payload);return "outbound";}}),
    fetchImpl:async(url,init)=>{requests.push({url,...init});return {ok:true,json:async()=>({data:{id:"synthetic-telnyx-id"}})};}});
  assert.deepEqual(await sender.sendWhatsApp(contact,"Hello"),{accepted:true,messageId:"synthetic-telnyx-id"});
  await sender.sendWhatsAppTemplate(contact,"approved_job","ar",["Cleaner"]);
  for(const request of requests){
    assert.equal(request.url,"https://api.telnyx.com/v2/messages/whatsapp");
    assert.equal(request.headers.authorization,"Bearer synthetic-telnyx-key");assert.equal(request.redirect,"error");
    const body=JSON.parse(request.body);assert.equal(body.from,config.telnyxFrom);assert.equal(body.to,`+${contact}`);
    assert.equal(body.messaging_profile_id,config.telnyxProfileId);
    assert.equal(body.messaging_product,undefined);
  }
  assert.deepEqual(JSON.parse(requests[0].body).whatsapp_message,{type:"text",text:{body:"Hello",preview_url:false}});
  assert.deepEqual(JSON.parse(requests[1].body).whatsapp_message.template.language,{code:"ar",policy:"deterministic"});
  assert.ok(!JSON.stringify(archived).includes(config.telnyxToken));
});
test("send kill switch, DB-backed opt-in, reply window and byte limits all remain enforced",async()=>{
  let requests=0;
  const make=(overrides={},store={})=>createWhatsAppSender({config:{...config,...overrides},store:fakeStore(store),
    fetchImpl:async()=>{requests++;throw Error("must not send");}});
  await assert.rejects(make({sendEnabled:false}).sendWhatsApp(contact,"Hello"),/whatsapp_sending_disabled/);
  await assert.rejects(make({enabled:false}).sendWhatsApp(contact,"Hello"),/whatsapp_cloud_disabled/);
  await assert.rejects(make({telnyxToken:""}).sendWhatsApp(contact,"Hello"),/whatsapp_not_configured/);
  await assert.rejects(make({telnyxProfileId:"invalid-profile"}).sendWhatsApp(contact,"Hello"),/whatsapp_not_configured/);
  await assert.rejects(make({}, {hasOptIn:async()=>false}).sendWhatsApp(contact,"Hello"),/recipient_opt_in_required/);
  await assert.rejects(make({}, {hasReplyWindow:async()=>false}).sendWhatsApp(contact,"Hello"),/customer_service_window_closed/);
  await assert.rejects(make().sendWhatsApp(contact,"ع".repeat(2100)),/invalid_message/);
  assert.equal(requests,0);
});
test("Telnyx contact windows and delivery-status keys share the webhook's provider namespace",async()=>{
  const expected=telnyxKeys(config,contact,"message"),observed=[];
  const sender=createWhatsAppSender({config,store:fakeStore({hasReplyWindow:async(...args)=>{observed.push(args);return false;},
    deliveryStatus:async(...args)=>{observed.push(args);return {status:"read"};}})});
  await assert.rejects(sender.sendWhatsApp(contact,"Hello"),/customer_service_window_closed/);
  assert.deepEqual(observed[0].slice(0,2),[expected.contactKey,expected.phoneKey]);
  assert.deepEqual(await sender.deliveryStatus("message"),{status:"read"});
  assert.deepEqual(observed[1],[expected.messageKey,expected.phoneKey]);
});
test("ambiguous sends are archived once and never retried; rejected provider bodies are discarded",async()=>{
  let attempts=0;const results=[];
  const sender=createWhatsAppSender({config,store:fakeStore({finishOutbound:async(...args)=>results.push(args)}),
    fetchImpl:async()=>{attempts++;throw Error("private provider failure");}});
  await assert.rejects(sender.sendWhatsApp(contact,"Hello"),/whatsapp_delivery_unknown/);
  assert.equal(attempts,1);assert.equal(results[0][1],"unknown");
  assert.ok(!JSON.stringify(results).includes("private provider failure"));
});
