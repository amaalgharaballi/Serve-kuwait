// Development DB only. Fake Meta credentials, synthetic payloads and no sends.
import assert from "node:assert/strict";
import { randomUUID,createHmac,generateKeyPairSync,sign } from "node:crypto";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { unusedPort } from "./test-browser.mjs";
import { cloudConfig,WEBHOOK_PATH,MAX_BODY_BYTES,fingerprint } from "../server/whatsapp/protocol.js";
import { createWhatsAppStore } from "../server/whatsapp/store.js";
import { createWhatsAppCloud } from "../server/whatsapp/index.js";
import { cleanupExpiredAuth } from "../server/cleanup.js";
import { createSlackAlerts } from "../server/whatsapp/slack.js";
import { TELNYX_WEBHOOK_PATH, telnyxKeys } from "../server/whatsapp/telnyx.js";

const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
assert.match(process.env.REPLIT_DEV_DATABASE_OID||"",/^\d+$/,"Confirm the development DB before this test.");
assert.equal((await pool.query("select oid::text from pg_database where datname=current_database()")).rows[0].oid,process.env.REPLIT_DEV_DATABASE_OID);
const appSecret=randomUUID(),verifyToken=randomUUID(),phoneId="123456789";
const telnyxPair=generateKeyPairSync("ed25519");
const telnyxPublic=telnyxPair.publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("base64");
const telnyxFrom="+96510000002",telnyxId=`telnyx-${randomUUID()}`;
const config=cloudConfig({WHATSAPP_CLOUD_ENABLED:"true",WHATSAPP_SEND_ENABLED:"false",META_APP_SECRET:appSecret,
  WHATSAPP_VERIFY_TOKEN:verifyToken,WHATSAPP_PHONE_NUMBER_ID:phoneId});
const phoneKey=fingerprint(appSecret,"phone",phoneId),children=[];
const stamp=String(Math.floor(Date.now()/1000)),phone="96510000000",messageId=`wamid.${randomUUID()}`;
const payload=(messages=[],statuses=[],id=phoneId)=>({object:"whatsapp_business_account",entry:[{changes:[{field:"messages",value:{
  metadata:{phone_number_id:id},messages,statuses}}]}]});
const incoming={id:messageId,from:phone,type:"text",timestamp:stamp,text:{body:"Private test code 123456 نص"}};
const signature=raw=>"sha256="+createHmac("sha256",appSecret).update(raw).digest("hex");
const telnyxConfig={...config,provider:"telnyx",telnyxToken:"synthetic-telnyx",telnyxPublicKey:telnyxPublic,
  telnyxFrom,ledgerSecret:appSecret,telnyxProfileId:"40000000-0000-4000-8000-000000000001"};
const telnyxPhoneKey=telnyxKeys(telnyxConfig,phone,telnyxId).phoneKey;
const telnyxPayload=type=>({data:{id:randomUUID(),event_type:type,occurred_at:new Date().toISOString(),payload:{
  id:telnyxId,type:"WHATSAPP",direction:type==="message.received"?"inbound":"outbound",
  from:{phone_number:type==="message.received"?`+${phone}`:telnyxFrom},
  to:type==="message.received"?telnyxFrom:[{phone_number:`+${phone}`,status:"read"}],
  body:{type:"text",text:{body:"Synthetic Telnyx test نص"}}}}});
async function start(enabled){
  const port=await unusedPort();
  const child=spawn(process.execPath,["server/index.js"],{env:{...process.env,
    PORT:String(port),SESSION_SECRET:appSecret,NODE_ENV:"development",REPLIT_DEPLOYMENT:"",
    WHATSAPP_CLOUD_ENABLED:String(enabled),WHATSAPP_SEND_ENABLED:"false",WHATSAPP_LOGIN_ENABLED:"false",
    WHATSAPP_AGENT_MODE:"off",
    META_APP_SECRET:appSecret,WHATSAPP_VERIFY_TOKEN:verifyToken,WHATSAPP_PHONE_NUMBER_ID:phoneId,SLACK_WORKERS_WEBHOOK_URL:"",
    WHATSAPP_TOKEN:"",TELNYX_API_KEY:"synthetic-telnyx",TELNYX_PUBLIC_KEY:telnyxPublic,TELNYX_WHATSAPP_FROM:telnyxFrom,
    TELNYX_MESSAGING_PROFILE_ID:telnyxConfig.telnyxProfileId,
    RESEND_API_KEY:"",resend_api_key:"",EMAIL_FROM:""},stdio:["ignore","ignore","pipe"]});
  let logs="";child.stderr.on("data",chunk=>logs+=chunk);
  children.push(child);const origin=`http://127.0.0.1:${port}`;
  for(let i=0;i<150;i++){
    if(child.exitCode!==null)throw Error("Isolated server exited.");
    try{if((await fetch(origin+"/health")).ok)return {origin,logs:()=>logs};}catch{}
    await delay(50);
  }
  throw Error("Isolated server did not start.");
}
try{
  const app=await start(true),url=app.origin+WEBHOOK_PATH;
  const summary=async()=> (await pool.query(`select
    (select count(*)::int from ads) as ads,
    (select count(*)::int from accounts) as accounts,
    (select count(*)::int from businesses) as businesses`)).rows[0];
  const before=await summary();
  const post=async(value,headers={})=>{
    const raw=typeof value==="string"?value:JSON.stringify(value);
    return fetch(url,{method:"POST",headers:{"content-type":"application/json","x-hub-signature-256":signature(raw),...headers},body:raw});
  };
  const challenge=new URLSearchParams({"hub.mode":"subscribe","hub.verify_token":verifyToken,"hub.challenge":"synthetic-challenge"});
  const verified=await fetch(`${url}?${challenge}`);assert.equal(verified.status,200);
  assert.equal(await verified.text(),"synthetic-challenge");assert.equal(verified.headers.get("cache-control"),"no-store");
  assert.match(verified.headers.get("content-security-policy"),/default-src/);
  challenge.set("hub.verify_token","bad");assert.equal((await fetch(`${url}?${challenge}`)).status,403);
  assert.equal((await post(payload([incoming]),{"x-hub-signature-256":"sha256="+"0".repeat(64)})).status,401);
  assert.equal((await post("{")).status,400);
  assert.equal((await post(payload(),{"content-type":"text/plain"})).status,415);
  assert.equal((await fetch(url,{method:"DELETE"})).status,405);
  assert.equal((await post(" ".repeat(MAX_BODY_BYTES+1))).status,413);
  assert.equal((await post(payload([incoming],[],"999999999"))).status,200);
  assert.equal((await pool.query("select count(*)::int as n from whatsapp_events where phone_key=$1",[phoneKey])).rows[0].n,0);
  const responses=await Promise.all(Array.from({length:5},()=>post(payload([incoming]))));
  for(const response of responses){assert.equal(response.status,200);assert.deepEqual(await response.json(),{received:true});assert.equal(response.headers.get("set-cookie"),null);}
  assert.equal((await pool.query("select count(*)::int as n from whatsapp_events where phone_key=$1",[phoneKey])).rows[0].n,1);
  const archived=(await pool.query("select direction,wa_id,type,text,status,raw,slack_alert_state from whatsapp_messages where message_id=$1",[messageId])).rows;
  assert.equal(archived.length,1);assert.deepEqual(archived[0],{direction:"in",wa_id:phone,type:"text",text:incoming.text.body,status:"received",raw:incoming,slack_alert_state:"pending"});
  const states=["read","sent","delivered","failed"].map((status,i)=>({id:messageId,recipient_id:phone,status,timestamp:String(Number(stamp)+i)}));
  assert.equal((await post(payload([],states))).status,200);
  const store=createWhatsAppStore(pool),service=createWhatsAppCloud(pool,{config});
  assert.equal((await service.sender.deliveryStatus(messageId)).status,"read");
  assert.equal((await pool.query("select count(*)::int as n from whatsapp_messages where message_id=$1",[messageId])).rows[0].n,5);
  const telnyxUrl=app.origin+TELNYX_WEBHOOK_PATH;
  const telnyxPost=async(value,options={})=>{
    const raw=typeof value==="string"?value:JSON.stringify(value);
    const stamp=options.stamp||String(Math.floor(Date.now()/1000));
    const signature=sign(null,Buffer.from(`${stamp}|${raw}`),telnyxPair.privateKey).toString("base64");
    return fetch(telnyxUrl,{method:"POST",headers:{"content-type":"application/json",
      "telnyx-timestamp":stamp,"telnyx-signature-ed25519":signature,...options.headers},body:raw});
  };
  assert.equal((await fetch(telnyxUrl)).status,405);
  assert.equal((await telnyxPost(telnyxPayload("message.received"),{headers:{"telnyx-signature-ed25519":"bad"}})).status,401);
  assert.equal((await telnyxPost(telnyxPayload("message.received"),{stamp:String(Number(stamp)-301)})).status,401);
  assert.equal((await telnyxPost("{")).status,400);
  const pretty=JSON.stringify(telnyxPayload("message.received"),null,2)+"\r\n";
  assert.equal((await telnyxPost(pretty)).status,200,"Raw pretty-printed JSON verifies without reserialization.");
  const millis=String(Date.now());
  assert.equal((await telnyxPost(telnyxPayload("message.received"),{stamp:millis})).status,401,"Timestamp must be Unix seconds.");
  assert.equal((await telnyxPost(telnyxPayload("message.received"),{headers:{"content-type":"text/plain"}})).status,415);
  const retries=await Promise.all(Array.from({length:5},()=>telnyxPost(telnyxPayload("message.received"))));
  assert.ok(retries.every(response=>response.status===200));
  assert.equal((await pool.query("select count(*)::int as n from whatsapp_messages where message_id=$1",[telnyxId])).rows[0].n,1);
  assert.equal((await pool.query("select slack_alert_state from whatsapp_messages where message_id=$1",[telnyxId])).rows[0].slack_alert_state,"pending");
  for(const type of ["message.echo","message.read","message.finalized"]){
    const e=telnyxPayload(type);if(type==="message.finalized")e.data.payload.to[0].status="delivery_failed";
    assert.equal((await telnyxPost(e)).status,200);
  }
  const telnyxRows=(await pool.query("select direction,type,status,slack_alert_state,raw from whatsapp_messages where message_id=$1",[telnyxId])).rows;
  assert.equal(telnyxRows.length,4);
  assert.equal(telnyxRows.filter(row=>row.slack_alert_state==="pending").length,1);
  assert.ok(telnyxRows.filter(row=>row.direction==="out").every(row=>row.slack_alert_state===null));
  const telnyxService=createWhatsAppCloud(null,{config:telnyxConfig,store});
  assert.equal((await telnyxService.sender.deliveryStatus(telnyxId)).status,"read");
  const windowKeys=telnyxKeys(telnyxConfig,phone,telnyxId);
  assert.equal(await store.hasReplyWindow(windowKeys.contactKey,windowKeys.phoneKey),true);
  // Exercise real SQL/outbound archiving/Slack claims in a transaction-local
  // shadow table. Never claim or mutate another developer's pending alerts.
  const isolated=await pool.connect();
  try {
    await isolated.query("begin");
    await isolated.query("create temporary table whatsapp_messages (like public.whatsapp_messages including all) on commit drop");
    // pg clients must not run concurrent queries; production uses pool.query.
    let tail=Promise.resolve();
    const query=(...args)=>{
      const result=tail.then(()=>isolated.query(...args));tail=result.catch(()=>{});return result;
    };
    const privateStore=createWhatsAppStore({query});
    const fakeRequests=[];
    const outgoing=createWhatsAppCloud(null,{config:{...config,sendEnabled:true,token:"synthetic-token"},
      store:{...privateStore,hasOptIn:async()=>true},fetchImpl:async(url,init)=>{
        fakeRequests.push({url,body:JSON.parse(init.body)});
        return {ok:true,json:async()=>({messages:[{id:"wamid.outbound-test"}]})};
      }});
    await outgoing.sendWhatsApp(phone,"A matching job");
    await outgoing.sendWhatsAppTemplate(phone,"approved_job","ar",["Barista"]);
    const outbound=(await query("select * from whatsapp_messages order by created_at,id")).rows;
    assert.equal(outbound.length,2);assert.ok(outbound.every(row=>row.direction==="out" && row.status==="accepted" && row.message_id==="wamid.outbound-test"));
    assert.ok(!JSON.stringify(outbound).includes("synthetic-token"));
    assert.ok(fakeRequests.every(request=>request.url===`https://graph.facebook.com/v25.0/${phoneId}/messages`));
    const telnyxRequests=[];
    const tx=createWhatsAppCloud(null,{config:{...telnyxConfig,sendEnabled:true},store:{...privateStore,hasOptIn:async()=>true},
      fetchImpl:async(url,init)=>{telnyxRequests.push({url,body:JSON.parse(init.body)});return {ok:true,json:async()=>({data:{id:"synthetic-outbound-telnyx"}})};}});
    await tx.sendWhatsApp(phone,"Synthetic Telnyx reply");
    await tx.sendWhatsAppTemplate(phone,"approved_job","ar",["Cleaner"]);
    assert.equal(telnyxRequests.length,2);
    assert.ok(telnyxRequests.every(request=>request.url==="https://api.telnyx.com/v2/messages/whatsapp"));
    assert.ok(telnyxRequests.every(request=>request.body.messaging_profile_id===telnyxConfig.telnyxProfileId));
    const txOutbound=(await query("select wa_id,text,raw from whatsapp_messages where message_id='synthetic-outbound-telnyx'")).rows;
    assert.equal(txOutbound.length,2);assert.ok(txOutbound.every(row=>row.wa_id===phone));
    assert.ok(!JSON.stringify(txOutbound).includes("synthetic-telnyx"));
    assert.equal(txOutbound.find(row=>row.text).text,"Synthetic Telnyx reply");
    await query(`insert into whatsapp_messages(event_key,direction,wa_id,type,text,status,raw,slack_alert_state)
      values('synthetic-slack','in',$1,'text',$2,'received','{}','pending')`,[phone,"x".repeat(120)]);
    const notifications=[];
    const makeAlert=()=>createSlackAlerts({enabled:true,webhookUrl:"https://hooks.slack.com/services/TEST/WORKERS/FAKE",
      store:privateStore,fetchImpl:async(url,init)=>{notifications.push(JSON.parse(init.body));return {ok:true,status:200};}});
    const alerts=[makeAlert(),makeAlert()];
    try{
      alerts.forEach(alert=>alert.kick());
      for(let i=0;i<100;i++){
        if((await query("select slack_alert_state from whatsapp_messages where event_key='synthetic-slack'")).rows[0].slack_alert_state==="sent")break;
        await delay(10);
      }
      assert.equal(notifications.length,1);
      assert.equal(notifications[0].text,`WhatsApp · +${phone}\n${"x".repeat(100)}`);
      const marked=(await query("select slack_alert_state,slack_attempts,slack_sent_at from whatsapp_messages where event_key='synthetic-slack'")).rows[0];
      assert.equal(marked.slack_alert_state,"sent");assert.equal(marked.slack_attempts,1);assert.ok(marked.slack_sent_at);
    }finally{await Promise.all(alerts.map(alert=>alert.stop()));}
  }finally{await isolated.query("rollback");isolated.release();}
  const contactKey=fingerprint(appSecret,"contact",phoneId,phone);
  assert.equal(await store.hasReplyWindow(contactKey,phoneKey,new Date(Number(stamp)*1000+1000)),true);
  assert.equal(await store.hasReplyWindow(contactKey,phoneKey,new Date((Number(stamp)+86400)*1000)),false);
  const rows=(await pool.query("select * from whatsapp_events where phone_key=$1",[phoneKey])).rows;
  for(const value of [phone,messageId,incoming.text.body,appSecret,verifyToken,"123456"])
    assert.ok(!JSON.stringify(rows).includes(value),"No private payload data may be retained.");
  const afterRestart=await start(true);
  const retry=await fetch(afterRestart.origin+WEBHOOK_PATH,{method:"POST",headers:{"content-type":"application/json",
    "x-hub-signature-256":signature(JSON.stringify(payload([incoming])))},body:JSON.stringify(payload([incoming]))});
  assert.equal(retry.status,200);
  assert.equal((await pool.query("select count(*)::int as n from whatsapp_events where phone_key=$1",[phoneKey])).rows[0].n,5);
  // Alter only this run's synthetic metadata to exercise retention.
  await pool.query("update whatsapp_events set received_at=now()-interval '31 days' where phone_key=$1 and status='sent'",[phoneKey]);
  await pool.query("update whatsapp_events set received_at=now()-interval '8 days' where phone_key=$1 and status='delivered'",[phoneKey]);
  await cleanupExpiredAuth(pool,{whatsappEnabled:true});
  assert.equal((await pool.query("select count(*)::int as n from whatsapp_events where phone_key=$1",[phoneKey])).rows[0].n,4);
  assert.equal((await service.sender.deliveryStatus(messageId)).status,"read");
  const unknown={id:messageId,recipient_id:phone,status:"future_provider_status",timestamp:stamp};
  assert.equal((await post(payload([],[unknown]))).status,200);
  assert.deepEqual((await pool.query("select raw from whatsapp_messages where message_id=$1 and status='future_provider_status'",[messageId])).rows[0].raw,unknown);
  const media={...incoming,id:`${messageId}.media`,type:"image",image:{id:"synthetic-media-id"}};
  delete media.text;
  assert.equal((await post(payload([media]))).status,200);
  const mediaRow=(await pool.query("select type,raw,slack_alert_state from whatsapp_messages where message_id=$1",[media.id])).rows[0];
  assert.equal(mediaRow.type,"image");assert.deepEqual(mediaRow.raw,media);assert.equal(mediaRow.slack_alert_state,null);
  const off=await start(false);assert.equal((await fetch(off.origin+WEBHOOK_PATH)).status,404);
  assert.equal((await fetch(off.origin+TELNYX_WEBHOOK_PATH,{method:"POST",body:"{}"})).status,404);
  const me=await fetch(app.origin+"/api/account/me").then(r=>r.json());
  assert.equal(me.whatsappLoginEnabled,false);assert.equal(me.defaultMethod,"email");
  assert.equal((await fetch(app.origin+"/api/account/otp/request",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({method:"email",email:"nobody@example.invalid"})})).status,403,"The webhook exception must not bypass normal CSRF.");
  assert.equal((await fetch(app.origin+WEBHOOK_PATH+"/",{method:"POST",headers:{"content-type":"application/json"},body:"{}"})).status,403,"No prefix/trailing-slash CSRF bypass.");
  assert.equal((await fetch(telnyxUrl+"/",{method:"POST",headers:{"content-type":"application/json"},body:"{}"})).status,403);
  assert.deepEqual(await summary(),before,"Webhooks must never create accounts, verify ads, or change listing counts.");
  const diagnostics=app.logs().trim().split("\n").filter(Boolean).map(line=>JSON.parse(line));
  assert.ok(diagnostics.some(entry=>entry.reason==="signature_malformed"));
  assert.ok(diagnostics.some(entry=>entry.reason==="timestamp_invalid"));
  for(const entry of diagnostics){
    assert.deepEqual(Object.keys(entry).sort(),["event","reason","route","status"]);
    assert.equal(entry.event,"telnyx_webhook_rejected");
    assert.equal(entry.route,TELNYX_WEBHOOK_PATH);
  }
  for(const value of [telnyxPublic,"synthetic-telnyx",appSecret,phone,telnyxId])
    assert.ok(!app.logs().includes(value),"Rejection logs must not contain private values.");
  console.log("PASS Meta + Telnyx HTTP signatures/replay/CSRF, concurrent message-ID dedup, inbound/echo/status archive, silent echoes/statuses, mock sends + Slack, reply windows/retention, unchanged ads/accounts; zero real provider sends.");
}finally{
  for(const child of children){child.kill("SIGTERM");await Promise.race([new Promise(resolve=>child.once("exit",resolve)),delay(1500)]);if(child.exitCode===null)child.kill("SIGKILL");}
  await pool.query("delete from whatsapp_events where phone_key=$1",[phoneKey]);
  await pool.query("delete from whatsapp_messages where message_id=any($1::text[])",[[messageId,`${messageId}.media`]]);
  await pool.query("delete from whatsapp_events where phone_key=$1",[telnyxPhoneKey]);
  await pool.query("delete from whatsapp_messages where message_id=$1",[telnyxId]);
  await pool.end();
}
