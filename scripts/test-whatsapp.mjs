import assert from "node:assert/strict";
import { test } from "node:test";
import { createHmac } from "node:crypto";
import { cloudConfig, validSignature, normalizeEvents, fingerprint, MAX_EVENTS } from "../server/whatsapp/protocol.js";
import { createWhatsAppSender } from "../server/whatsapp/sender.js";
import { createWhatsAppStore } from "../server/whatsapp/store.js";
import { createWhatsAppCloud } from "../server/whatsapp/index.js";
import { Readable } from "node:stream";
import { createSlackAlerts,slackAlertPayload,validSlackWebhook } from "../server/whatsapp/slack.js";

const config = cloudConfig({ WHATSAPP_CLOUD_ENABLED:"true",WHATSAPP_SEND_ENABLED:"true",
  WHATSAPP_TOKEN:"synthetic-token",WHATSAPP_PHONE_NUMBER_ID:"123456789",META_APP_SECRET:"synthetic-app-secret",
  WHATSAPP_VERIFY_TOKEN:"synthetic-verify-token" });
const time = new Date("2026-12-03T10:00:00Z"), stamp=String(time.getTime()/1000);
function payload(messages=[],statuses=[],phoneId=config.phoneId) {
  return {object:"whatsapp_business_account",entry:[{changes:[{field:"messages",
    value:{metadata:{phone_number_id:phoneId},messages,statuses}}]}]};
}
const inbound={id:"wamid.test",from:"96510000000",timestamp:stamp,type:"text",text:{body:"Private Arabic نص 123456"}};
const fakeStore=(extra={})=>({hasReplyWindow:async()=>true,hasOptIn:async()=>true,
  beginOutbound:async()=>"synthetic-outbound",finishOutbound:async()=>{},...extra});

test("cloud and sending default OFF independently of login/provider configuration",()=>{
  assert.equal(cloudConfig({WHATSAPP_TOKEN:"present",WHATSAPP_LOGIN_ENABLED:"true"}).enabled,false);
  assert.equal(cloudConfig({WHATSAPP_CLOUD_ENABLED:"true"}).sendEnabled,false);
});
test("raw-byte HMAC accepts UTF-8 and rejects edits, absent/malformed signatures",()=>{
  const raw=Buffer.from(JSON.stringify(payload([inbound])));
  const signature="sha256="+createHmac("sha256",config.appSecret).update(raw).digest("hex");
  assert.equal(validSignature(raw,signature,config.appSecret),true);
  for(const invalid of ["",undefined,"sha1=abc","sha256=00","sha256="+"0".repeat(64)])
    assert.equal(validSignature(raw,invalid,config.appSecret),false);
  assert.equal(validSignature(Buffer.concat([raw,Buffer.from(" ")]),signature,config.appSecret),false);
  assert.equal(validSignature(raw,signature,""),false);
});
test("normalization archives exact messages privately; metadata stays hashed and retry dedup stays stable",()=>{
  const events=normalizeEvents(payload([inbound]),config,time.getTime());
  assert.equal(events.length,1);
  for(const secret of [inbound.from,inbound.id,inbound.text.body,"123456",config.appSecret])
    assert.ok(!JSON.stringify(events.map(({message,...metadata})=>metadata)).includes(secret));
  assert.equal(events[0].message.waId,inbound.from);
  assert.equal(events[0].message.text,inbound.text.body);
  assert.deepEqual(events[0].message.raw,inbound);
  assert.equal(events[0].dedupKey,normalizeEvents(payload([{...inbound,timestamp:String(Number(stamp)-1)}]),config,time.getTime())[0].dedupKey);
  assert.notEqual(events[0].dedupKey,normalizeEvents(payload([{...inbound,id:"wamid.other"}]),config,time.getTime())[0].dedupKey);
  assert.equal(events[0].archiveKey,normalizeEvents(payload([inbound]),{...config,appSecret:"rotated-synthetic-secret"},time.getTime())[0].archiveKey);
  assert.deepEqual(normalizeEvents(payload([inbound],[],"999999999"),config),[]);
  assert.deepEqual(normalizeEvents({object:"other"},config),[]);
});
test("normalizer archives batches including unknown statuses, ignores invalid/future items and caps work",()=>{
  const statuses=["sent","delivered","read","failed","unknown"].map(status=>({id:"wamid.out",recipient_id:inbound.from,timestamp:stamp,status,
    errors:[{message:"Private provider detail"}]}));
  assert.equal(normalizeEvents(payload([inbound],statuses),config,time.getTime()).length,6);
  assert.deepEqual(normalizeEvents(payload([{...inbound,from:"bad"}]),config,time.getTime()),[]);
  assert.deepEqual(normalizeEvents(payload([{...inbound,timestamp:String(Number(stamp)+3600)}]),config,time.getTime()),[]);
  assert.throws(()=>normalizeEvents(null,config),/invalid_payload/);
  assert.throws(()=>normalizeEvents(payload(Array(MAX_EVENTS+1).fill(inbound)),config,time.getTime()),/too_many_events/);
  assert.throws(()=>normalizeEvents({object:"whatsapp_business_account",entry:Array(MAX_EVENTS+1).fill({})},config),/too_many_events/);
});
test("sender requires switches, valid configuration, consent, a valid recipient and a signed-event reply window",async()=>{
  let calls=0,window=false;
  const store=fakeStore({hasReplyWindow:async()=>window}),fetchImpl=async()=>{calls++;return {ok:true,json:async()=>({messages:[{id:"wamid.accepted"}]})};};
  const make=(overrides={})=>createWhatsAppSender({config:{...config,...overrides},store,fetchImpl,now:()=>time});
  const args={to:"+965 10000000",text:"Hello",optInConfirmed:true};
  await assert.rejects(make({enabled:false}).sendText(args),/whatsapp_cloud_disabled/);
  await assert.rejects(make({sendEnabled:false}).sendText(args),/whatsapp_sending_disabled/);
  await assert.rejects(make({token:""}).sendText(args),/whatsapp_not_configured/);
  await assert.rejects(make({version:"../../evil"}).sendText(args),/whatsapp_not_configured/);
  await assert.rejects(make().sendText({...args,to:"123"}),/invalid_recipient/);
  await assert.rejects(make().sendText({...args,optInConfirmed:false}),/recipient_opt_in_required/);
  await assert.rejects(make().sendText(args),/customer_service_window_closed/);
  await assert.rejects(make().sendText({...args,text:"x".repeat(4097)}),/invalid_message/);
  assert.equal(calls,0);
  window=true;assert.deepEqual(await make().sendText(args),{accepted:true,messageId:"wamid.accepted"});assert.equal(calls,1);
});
test("text/template requests target only Meta with server auth; templates may be sent outside reply window",async()=>{
  const calls=[];
  const sender=createWhatsAppSender({config,store:fakeStore(),
    fetchImpl:async(url,init)=>{calls.push({url,...init});return {ok:true,json:async()=>({messages:[{id:"wamid.safe"}],contacts:[{wa_id:inbound.from}]})};}});
  assert.deepEqual(await sender.sendText({to:inbound.from,text:"مرحبا",optInConfirmed:true}),{accepted:true,messageId:"wamid.safe"});
  assert.equal(calls[0].url,"https://graph.facebook.com/v25.0/123456789/messages");
  assert.equal(calls[0].headers.authorization,`Bearer ${config.token}`);
  assert.equal(calls[0].redirect,"error");
  assert.equal(JSON.parse(calls[0].body).text.body,"مرحبا");
  assert.equal(JSON.parse(calls[0].body).messaging_product,"whatsapp");
  await sender.sendTemplate({to:inbound.from,name:"approved_template",language:"en_US",optInConfirmed:true,components:[{type:"body",parameters:[{type:"text",text:"Example"}]}]});
  assert.equal(JSON.parse(calls[1].body).template.language.code,"en_US");
  for(const invalid of [{name:"Bad name"},{language:"../bad"},{components:{}},{components:[{type:"evil"}]}])
    await assert.rejects(sender.sendTemplate({to:inbound.from,name:"valid_template",optInConfirmed:true,...invalid}),/invalid_template/);
  assert.equal(calls.length,2);
});
test("provider rejection, malformed JSON and timeouts are redacted and never retried",async()=>{
  for(const [fetchImpl,expected] of [
    [async()=>({ok:false,status:429}),"whatsapp_rate_limited"],
    [async()=>({ok:false,status:401}),"whatsapp_provider_rejected"],
    [async()=>({ok:true,json:async()=>{throw Error("recipient secret 123456");}}),"whatsapp_invalid_response"],
    [async()=>({ok:true,json:async()=>({contacts:[{wa_id:inbound.from}]})}),"whatsapp_invalid_response"],
    [async()=>{throw Error("synthetic-token recipient 123456");},"whatsapp_delivery_unknown"]
  ]){
    let calls=0;
    const sender=createWhatsAppSender({config,store:fakeStore(),fetchImpl:async(...args)=>{calls++;return fetchImpl(...args);}});
    await assert.rejects(sender.sendText({to:inbound.from,text:"private",optInConfirmed:true}),error=>error.message===expected);
    assert.equal(calls,1);
  }
});
test("store rolls back failures and releases its connection instead of acknowledging a partial batch",async()=>{
  const calls=[];
  const store=createWhatsAppStore({connect:async()=>({query:async sql=>{
    calls.push(sql);if(sql.startsWith("insert"))throw Error("storage unavailable");
  },release:()=>calls.push("release")})});
  await assert.rejects(store.record(normalizeEvents(payload([inbound]),config,time.getTime())),/storage unavailable/);
  assert.ok(calls.includes("rollback"));assert.equal(calls.at(-1),"release");assert.ok(!calls.includes("commit"));
});
test("webhook storage failures return retryable 503 with redacted responses and logs",async()=>{
  const raw=Buffer.from(JSON.stringify(payload([inbound]))),req=Readable.from([raw]),logs=[];
  req.method="POST";req.headers={"content-type":"application/json","x-hub-signature-256":"sha256="+createHmac("sha256",config.appSecret).update(raw).digest("hex")};
  const res={writeHead(status){this.status=status;},end(body){this.body=body;}};
  const service=createWhatsAppCloud(null,{config,store:{record:async()=>{throw Error("private recipient/token 123456");}}});
  const original=console.error;
  try{console.error=(...args)=>logs.push(args);await service.handleWebhook(req,res,new URL("http://example.invalid/api/whatsapp/webhook"));}
  finally{console.error=original;}
  assert.equal(res.status,503);assert.deepEqual(JSON.parse(res.body),{error:"webhook_unavailable"});
  assert.deepEqual(logs,[["WhatsApp webhook persistence failed"]]);
});
test("sender state lookup failures do not leak internal errors or attempt sending",async()=>{
  let calls=0;
  const fail=async()=>{throw Error("private connection/details 123456");};
  const sender=createWhatsAppSender({config,store:{hasReplyWindow:fail,deliveryStatus:fail},fetchImpl:async()=>{calls++;}});
  await assert.rejects(sender.sendText({to:inbound.from,text:"Hello",optInConfirmed:true}),/whatsapp_state_unavailable/);
  await assert.rejects(sender.deliveryStatus("wamid.test"),/whatsapp_state_unavailable/);
  assert.equal(calls,0);
});
test("named send helpers require stored consent, normalize template params, and log outbound attempts/results",async()=>{
  const saved=[],finished=[],requests=[];
  let optedIn=false;
  const sender=createWhatsAppSender({config,store:fakeStore({
    hasOptIn:async()=>optedIn,beginOutbound:async payload=>{saved.push(payload);return "row-id";},
    finishOutbound:async(...args)=>finished.push(args)
  }),fetchImpl:async(url,init)=>{requests.push({url,...init});return {ok:true,json:async()=>({messages:[{id:"wamid.out"}]})};}});
  await assert.rejects(sender.sendWhatsApp(inbound.from,"Hello"),/recipient_opt_in_required/);
  assert.equal(requests.length,0);optedIn=true;
  await sender.sendWhatsApp(inbound.from,"Hello");
  await sender.sendWhatsAppTemplate(inbound.from,"approved_job","ar",["Barista",220]);
  assert.equal(saved.length,2);assert.equal(saved[0].text.body,"Hello");
  assert.deepEqual(saved[1].template.components,[{type:"body",parameters:[{type:"text",text:"Barista"},{type:"text",text:"220"}]}]);
  assert.equal(finished[0][1],"accepted");assert.equal(finished[0][2],"wamid.out");
  assert.ok(!JSON.stringify(saved).includes(config.token));
});
test("missing provider config fails safely before recording or sending",async()=>{
  for(const key of ["token","phoneId","appSecret"]){
    let calls=0;
    const sender=createWhatsAppSender({config:{...config,[key]:""},store:fakeStore(),fetchImpl:async()=>{calls++;}});
    await assert.rejects(sender.sendWhatsApp(inbound.from,"Hello"),/whatsapp_not_configured/);assert.equal(calls,0);
  }
});
test("outbound timeout is archived as unknown with no credential leak and no retry",async()=>{
  const results=[];let calls=0;
  const sender=createWhatsAppSender({config,store:fakeStore({finishOutbound:async(...args)=>results.push(args)}),
    fetchImpl:async()=>{calls++;throw Error("synthetic-token");}});
  await assert.rejects(sender.sendWhatsApp(inbound.from,"Hello"),/whatsapp_delivery_unknown/);
  assert.equal(calls,1);assert.equal(results[0][1],"unknown");
  assert.ok(!JSON.stringify(results).includes(config.token));
});
test("Slack webhook validation and plain text snippet prevent host/redirect/mention injection",()=>{
  assert.equal(validSlackWebhook("https://hooks.slack.com/services/TEST/WORKERS/FAKE"),true);
  for(const bad of ["http://hooks.slack.com/services/A/B/C","https://evil.invalid/services/A/B/C","https://hooks.slack.com.evil.invalid/services/A/B/C","https://user:pass@hooks.slack.com/services/A/B/C"])
    assert.equal(validSlackWebhook(bad),false);
  const alert=slackAlertPayload({wa_id:inbound.from,text:"@channel <https://evil.invalid> "+"ع".repeat(120)});
  assert.equal(alert.blocks[0].text.type,"plain_text");assert.equal(alert.mrkdwn,false);
  assert.equal(Array.from(alert.text.split("\n")[1]).length,100);assert.ok(alert.text.includes(inbound.from));
});
test("Slack worker sends each claimed text once, acknowledges success, and supports bounded retries",async()=>{
  const finishes=[],requests=[];
  let queue=[{id:"a",wa_id:inbound.from,text:"Hello",slack_attempts:1},{id:"b",wa_id:inbound.from,text:"مرحبا",slack_attempts:1}];
  const alerts=createSlackAlerts({enabled:true,webhookUrl:"https://hooks.slack.com/services/TEST/WORKERS/FAKE",
    store:{claimAlert:async()=>queue.shift(),finishAlert:async(...args)=>finishes.push(args)},
    fetchImpl:async(url,init)=>{requests.push(JSON.parse(init.body));return {ok:requests.length===1,status:requests.length===1?200:429,headers:{get:()=>"45"}};}});
  alerts.kick();alerts.kick();await new Promise(resolve=>setImmediate(resolve));await alerts.stop();
  assert.equal(requests.length,2);assert.deepEqual(finishes[0],["a",{sent:true,retrySeconds:null}]);
  assert.deepEqual(finishes[1],["b",{sent:false,retrySeconds:45}]);
  let claims=0;
  const unavailable=createSlackAlerts({enabled:true,webhookUrl:"",store:{claimAlert:async()=>{claims++;}},fetchImpl:async()=>assert.fail("No external request")});
  unavailable.start();unavailable.kick();await unavailable.stop();assert.equal(claims,0);
});
test("GET verification uses the specified token/mode; absent secrets fail safely",async()=>{
  const invoke=async(settings,path,method="GET")=>{
    const req=Readable.from([]);req.method=method;req.headers={};
    const res={writeHead(status){this.status=status;},end(body){this.body=body;}};
    await createWhatsAppCloud(null,{config:{...config,...settings},store:fakeStore()})
      .handleWebhook(req,res,new URL("https://example.invalid/api/whatsapp/webhook"+path));
    return res;
  };
  const query="?hub.mode=subscribe&hub.verify_token=synthetic-verify-token&hub.challenge=12345";
  const valid=await invoke({},query);assert.equal(valid.status,200);assert.equal(valid.body,"12345");
  assert.equal((await invoke({},query.replace("subscribe","invalid"))).status,403);
  assert.equal((await invoke({verifyToken:""},query)).status,403);
  assert.equal((await invoke({appSecret:""},"","POST")).status,503);
  assert.equal((await invoke({phoneId:""},"","POST")).status,503);
  assert.equal((await invoke({},"","POST")).status,401);
});
test("Meta acknowledgement never waits for a slow Slack webhook",async()=>{
  const raw=Buffer.from(JSON.stringify(payload([inbound]))),req=Readable.from([raw]);
  req.method="POST";req.headers={"content-type":"application/json","x-hub-signature-256":"sha256="+createHmac("sha256",config.appSecret).update(raw).digest("hex")};
  let resolveSlack,calls=0,claimed=false,finished=false;
  const res={writeHead(status){this.status=status;},end(body){this.body=body;}};
  const service=createWhatsAppCloud(null,{config:{...config,slackWebhookUrl:"https://hooks.slack.com/services/TEST/WORKERS/FAKE"},
    store:{...fakeStore(),record:async()=>1,claimAlert:async()=>{
      if(claimed)return null;claimed=true;return {id:"row",wa_id:inbound.from,text:"Hello",slack_attempts:1};
    },finishAlert:async()=>{finished=true;}},
    slackFetchImpl:async()=>{calls++;return new Promise(resolve=>{resolveSlack=resolve;});}});
  await service.handleWebhook(req,res,new URL("https://example.invalid/api/whatsapp/webhook"));
  assert.equal(res.status,200);assert.equal(finished,false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,1);assert.equal(finished,false);
  resolveSlack({ok:true,status:200});await service.stopAlerts();assert.equal(finished,true);
});
