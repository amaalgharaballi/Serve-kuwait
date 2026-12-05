// Development only. Main preview must be stopped: another Slack worker could
// otherwise claim synthetic alerts even though every provider here is mocked.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import pg from "pg";
import {cloudConfig} from "../server/whatsapp/protocol.js";
import {telnyxKeys,normalizeTelnyxEvents} from "../server/whatsapp/telnyx.js";
import {createWhatsAppStore} from "../server/whatsapp/store.js";
import {createAgentStore} from "../server/whatsapp/agent-store.js";
import {createWhatsAppAgent} from "../server/whatsapp/agent.js";
import {createWhatsAppSender} from "../server/whatsapp/sender.js";
import {createSlackAlerts} from "../server/whatsapp/slack.js";
import {agentConfig} from "../server/whatsapp/agent-config.js";
import {agentChatKey,HOURS,requestFields} from "../server/whatsapp/agent-policy.js";
import {createAgentBudget,usageDayFor} from "../server/whatsapp/agent-budget.js";
import {clearAgentPause} from "../server/whatsapp/agent-admin.js";

assert.match(process.env.REPLIT_DEV_DATABASE_OID || "",/^\d+$/,"Confirm the development DB OID first.");
assert.notEqual(process.env.NODE_ENV,"production","Never run against production.");
assert.ok(!["1","true"].includes(process.env.REPLIT_DEPLOYMENT),"Never run in a deployment.");
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
const digits=String(Math.floor(Math.random()*899999)+100000);
const phone="96551"+digits,secondPhone="96552"+digits,business="+96553"+digits;
const thirdPhone="96554"+digits;
const fourthPhone="96555"+digits;
const fifthPhone="96556"+digits;
const sixthPhone="96557"+digits;
const phones=[phone,secondPhone,thirdPhone,fourthPhone,fifthPhone,sixthPhone],secret=randomUUID(),account=randomUUID();
const config={...cloudConfig({WHATSAPP_CLOUD_ENABLED:"true",WHATSAPP_SEND_ENABLED:"true",
  TELNYX_API_KEY:"synthetic-token-only",SESSION_SECRET:secret,TELNYX_WHATSAPP_FROM:business}),
  telnyxProfileId:"40000000-0000-4000-8000-000000000001"};
const chatKeys=phones.map(p=>agentChatKey(business,p,secret));
const baseline=new Date();let clock=new Date(+baseline);
const now=()=>new Date(+clock);
const messages=createWhatsAppStore(pool);
const store=createAgentStore(pool,{business,secret,now});
const originalSnapshot=store.snapshot;
store.snapshot=async row=>({...await originalSnapshot(row),hasAgentReply:true});
// These fixture flows exercise per-chat behaviour; global-budget concurrency is
// tested separately on an isolated future day, never the owner's current budget.
store.agentBudget=async()=>true;
store.takeAnthropicCall=async()=>true;
const empty=()=>Object.fromEntries(requestFields.map(key=>[key,null]));
const baseDecision={classification:"worker",language:"en",action:"worker_help",faq:"post",
  summary:"Worker wants to post a free ad",request:empty()};
let ownsFixtures=false,aiCalls=0,sends=0,slackPayloads=[],ownedBudgetDays=[],beforeAcceptance=null;
const sender=createWhatsAppSender({config,store:messages,now,fetchImpl:async(url,options)=>{
  assert.equal(url,"https://api.telnyx.com/v2/messages/whatsapp");
  const body=JSON.parse(options.body);
  assert.ok(phones.some(p=>"+"+p===body.to));
  assert.equal(body.from,business);
  if(beforeAcceptance)await beforeAcceptance(body);
  sends++;return new Response(JSON.stringify({data:{id:"synthetic-agent-"+randomUUID()}}));
}});
function payload(contact,type,text,at=new Date(+now()-1000)){
  return {data:{id:randomUUID(),event_type:type,occurred_at:at.toISOString(),payload:{
    id:randomUUID(),type:"WHATSAPP",direction:type==="message.received"?"inbound":"outbound",
    from:{phone_number:type==="message.received"?"+"+contact:business},
    to:type==="message.received"?business:[{phone_number:"+"+contact,status:"delivered"}],
    body:{type:"text",text:{body:text}}}}};
}
async function archive(raw){
  const events=normalizeTelnyxEvents(raw,config,+now());
  assert.equal(events.length,1);
  await messages.record(events);
  return (await pool.query("select id as inbound_id,wa_id,text,type,raw,created_at from whatsapp_messages where event_key=$1",
    [events[0].archiveKey])).rows[0];
}
function bot(mode,decide=()=>baseDecision,agentStore=store){
  return createWhatsAppAgent({pool,cloud:config,config:agentConfig({WHATSAPP_AGENT_MODE:mode,ANTHROPIC_API_KEY:"synthetic"}),
    store:agentStore,sender,anthropic:{async decide(input){aiCalls++;return decide(input);}}});
}
try{
  assert.equal((await pool.query("select oid::text from pg_database where datname=current_database()")).rows[0].oid,
    process.env.REPLIT_DEV_DATABASE_OID);
  assert.equal((await pool.query("select 1 from whatsapp_messages where wa_id=any($1::text[])",[phones])).rowCount,0);
  assert.equal((await pool.query("select 1 from whatsapp_agent_chats where business_number=$1",[business])).rowCount,0);
  ownsFixtures=true;
  const defaultsBefore=(await pool.query(`select c.relname,a.attname,pg_get_expr(d.adbin,d.adrelid) as expr
    from pg_attrdef d join pg_attribute a on a.attrelid=d.adrelid and a.attnum=d.adnum
    join pg_class c on c.oid=d.adrelid where c.relname in ('ads','sample_jobs')
    order by c.relname,a.attname`)).rows;
  const raw=payload(phone,"message.received","I want to post an ad");
  const first=await archive(raw);
  await archive({...raw,data:{...raw.data,id:randomUUID()}}); // Provider retry.
  await store.enqueue();await store.enqueue();
  assert.equal((await pool.query("select 1 from whatsapp_agent_jobs where inbound_id=$1",[first.inbound_id])).rowCount,1);
  const claimed=(await Promise.all([store.claim(),store.claim()])).filter(Boolean);
  assert.equal(claimed.length,1,"Concurrent workers cannot own the same chat.");
  const shadow=bot("shadow");
  await shadow.process(claimed[0]);
  await shadow.process(claimed[0]); // A duplicate cannot create/send another reply.
  assert.equal(sends,0);
  let drafts=(await pool.query(`select * from whatsapp_messages where wa_id=$1 and type='agent_draft'`,[phone])).rows;
  assert.equal(drafts.length,1);assert.equal(drafts[0].status,"shadow");
  assert.equal(drafts[0].slack_alert_state,"pending");
  assert.match(drafts[0].text,/post=seeking/);
  console.log("PASS durable duplicate/concurrent claims; shadow archives one draft and never sends.");

  // Only new account/ad fixtures, never modify an existing listing.
  await pool.query("insert into accounts(id,email) values($1,$2)",[account,`agent-${account}@example.test`]);
  const uniqueRole="Barista audit "+account.slice(0,6),adIds=[];
  for(const [area,hidden,expired] of [["Salmiya",false,false],["Hawalli",false,false],
    ["Salmiya",true,false],["Salmiya",false,true]]){
    const id=randomUUID();adIds.push(id);
    await pool.query(`insert into ads(id,account_id,kind,lang,category,job_title,job_title_custom,
      title_en,title_ar,title,area,description,poster_name,whatsapp,can_transfer,whatsapp_opt_in,hidden,expires_at)
      values($1,$2,'seeking','en','cafe',$3,true,$3,'باريستا تجريبي',$3,$4,
        'Synthetic agent test only','Synthetic worker',$5,'ready',true,$6,$7)`,
    [id,account,uniqueRole,area,secondPhone,hidden,new Date(+now()+(expired?-HOURS:24*HOURS))]);
  }
  const request={...empty(),role:uniqueRole,category:"cafe",area:"Salmiya",salary_min:220,salary_max:260,
    start_date:"Next week",company_name:"Synthetic café"};
  // More than the former 50-row candidate window, all newer but unrelated.
  await pool.query(`insert into ads(account_id,kind,lang,category,job_title,title,area,description,
    poster_name,whatsapp,can_transfer,hidden,expires_at)
    select $1,'seeking','en','cafe','Juice / dessert bar staff','Juice / dessert bar staff',
      'Salmiya','Synthetic unrelated role fixture','Synthetic worker',$2,'ready',false,$3
    from generate_series(1,55)`,[account,secondPhone,new Date(+now()+24*HOURS)]);
  const candidates=await store.workers(request);
  assert.ok(candidates.some(w=>w.id===adIds[0]) && candidates.some(w=>w.id===adIds[1]),
    "Older same-role workers must not disappear behind 50 newer unrelated ads.");
  assert.ok(candidates.every(w=>!Object.hasOwn(w,"whatsapp") && !Object.hasOwn(w,"poster_name")));
  const employer=bot("live",()=>({...baseDecision,classification:"employer",action:"intake",request}));
  await archive(payload(phone,"message.received","I want to hire a barista"));
  await employer.kick();
  assert.equal(sends,1,"Employers with no worker opt-in ad can reply to their own verified inbound.");
  const saved=(await pool.query("select * from employer_requests where chat_key=$1",[chatKeys[0]])).rows;
  assert.equal(saved.length,1);assert.equal(saved[0].salary_max,260);assert.equal(saved[0].company_name,"Synthetic café");
  const sent=(await pool.query(`select * from whatsapp_messages where wa_id=$1 and direction='out'
    and type='text' and status='accepted'`,[phone])).rows;
  assert.equal(sent.length,1);assert.match(sent[0].text,new RegExp(adIds[0]));
  assert.match(sent[0].text,new RegExp(adIds[1]));
  assert.equal(saved[0].status,"matched");
  assert.doesNotMatch(sent[0].text,new RegExp(adIds[2]+"|"+adIds[3]+"|"+secondPhone));
  assert.ok(sent[0].raw.agent_inbound_id);
  const liveDraft=(await pool.query("select * from whatsapp_messages where event_key=$1",
    [`agent-draft:${saved[0].source_message_id}`])).rows[0];
  assert.equal(liveDraft.status,"sent");
  assert.equal(liveDraft.slack_alert_state,"pending","Every accepted live reply queues a sent monitoring alert.");
  console.log("PASS employer intake persists; live reply uses only live public worker links, never contacts.");

  // Shadow drafts are not fabricated 'assistant' turns in customer history.
  const checkRow={...first,chat_key:chatKeys[0]};
  const history=await store.snapshot(checkRow);
  assert.ok(history.history.every(h=>!h.content.includes("post=seeking")));
  for(let i=0;i<7;i++){
    await pool.query(`insert into whatsapp_messages
      (id,event_key,direction,wa_id,type,text,status,raw) values($1,$2,'out',$3,'agent_draft','Synthetic budget draft','shadow',$4::jsonb)`,
    [randomUUID(),"synthetic-budget:"+randomUUID(),phone,JSON.stringify({agent:{business}})]);
  }
  assert.equal((await store.snapshot(checkRow)).count,9);
  const budgetFirst=await archive(payload(phone,"message.received","Looking for work"));
  const budgetSecond=await archive(payload(phone,"message.received","How do I post?"));
  const callsBefore=aiCalls,sendsBefore=sends;
  await Promise.all([bot("live").kick(),bot("live").kick()]);
  assert.equal(sends-sendsBefore,1);assert.equal(aiCalls-callsBefore,1);
  assert.equal((await store.snapshot(checkRow)).count,10);
  const budgetStates=(await pool.query("select status,reason from whatsapp_agent_jobs where inbound_id=any($1::uuid[])",
    [[budgetFirst.inbound_id,budgetSecond.inbound_id]])).rows;
  assert.ok(budgetStates.some(j=>j.reason==="daily_limit"));
  console.log("PASS multiple instances respect the ten-per-Kuwait-day budget before inference/sending.");

  const echo=await archive(payload(phone,"message.echo","Manual reply"));
  await store.enqueue();
  assert.equal((await pool.query("select 1 from whatsapp_agent_jobs where inbound_id=$1",[echo.inbound_id])).rowCount,0);
  assert.equal((await store.snapshot(checkRow)).reason,"human_takeover");
  clock=new Date(+baseline+11*HOURS);
  assert.equal((await store.snapshot(checkRow)).reason,"human_takeover");
  clock=new Date(+baseline+13*HOURS);
  assert.equal((await store.snapshot(checkRow)).reason,undefined);
  clock=new Date(+baseline+25*HOURS);
  assert.equal((await store.snapshot(checkRow)).reason,"window_closed");
  clock=new Date(+baseline);
  console.log("PASS echoes never queue an agent; takeover lasts 12 hours and inbound windows close after 24.");

  const humanRow=await archive(payload(secondPhone,"message.received","Please get Ahmad, a human"));
  const humanBot=bot("live");
  const beforeHuman=sends;
  await humanBot.kick();assert.equal(sends,beforeHuman+1);
  const chat=(await pool.query("select * from whatsapp_agent_chats where chat_key=$1",[chatKeys[1]])).rows[0];
  assert.equal(+new Date(chat.paused_until),+baseline+24*HOURS);
  assert.equal(chat.pause_source_id,humanRow.inbound_id);
  await archive(payload(secondPhone,"message.received","Hello again"));
  const beforePause=aiCalls;
  await humanBot.kick();assert.equal(aiCalls,beforePause);assert.equal(sends,beforeHuman+1);
  assert.equal(await messages.hasOptIn(secondPhone),true);
  await archive(payload(secondPhone,"message.received","STOP"));
  await humanBot.kick();
  assert.equal(await messages.hasOptIn(secondPhone),false);
  await assert.rejects(sender.sendInboundReply(humanRow.inbound_id,"No send after STOP"),/inbound_reply_not_allowed/);
  assert.equal((await pool.query("select stopped from whatsapp_agent_chats where chat_key=$1",[chatKeys[1]])).rows[0].stopped,true);
  console.log("PASS hand-off pauses 24 hours; STOP wins during a pause and prevents later opt-in helper sends.");

  // A real DB echo committed while inference runs must suppress the draft.
  await archive(payload(thirdPhone,"message.received","I want to post an ad"));
  const beforeRace=sends;
  await bot("live",async()=>{
    await archive(payload(thirdPhone,"message.echo","Human took over during inference"));
    return baseDecision;
  }).kick();
  assert.equal(sends,beforeRace);
  assert.equal((await pool.query("select 1 from whatsapp_messages where wa_id=$1 and type='agent_draft'",[thirdPhone])).rowCount,0);
  console.log("PASS a committed human echo during inference prevents both drafting and sending.");

  await archive(payload(fourthPhone,"message.received","Abdulwahab"));
  const beforeGreeting=aiCalls;
  await bot("shadow",()=>{assert.fail("A name should not call Anthropic.");}).kick();
  let introChat=(await pool.query("select * from whatsapp_agent_chats where chat_key=$1",[chatKeys[3]])).rows[0];
  assert.equal(introChat.unclear_count,1);assert.equal(introChat.paused_until,null);
  assert.equal(aiCalls,beforeGreeting);
  const restartedStore=createAgentStore(pool,{business,secret,now});
  const restartedSnapshot=restartedStore.snapshot;
  restartedStore.snapshot=async row=>({...await restartedSnapshot(row),hasAgentReply:true});
  restartedStore.agentBudget=async()=>true;restartedStore.takeAnthropicCall=async()=>true;
  const hiringBot=bot("shadow",()=>({...baseDecision,classification:"employer",action:"intake",request}),restartedStore);
  await archive(payload(fourthPhone,"message.received","Looking for a barista"));
  await hiringBot.kick();
  introChat=(await pool.query("select * from whatsapp_agent_chats where chat_key=$1",[chatKeys[3]])).rows[0];
  assert.equal(introChat.unclear_count,0);assert.equal(introChat.paused_until,null);
  const unclearBot=bot("shadow",()=>({...baseDecision,classification:"other",action:"handoff",handoff_reason:"unclear"}));
  await archive(payload(fourthPhone,"message.received","???"));await unclearBot.kick();
  assert.equal((await pool.query("select paused_until from whatsapp_agent_chats where chat_key=$1",[chatKeys[3]])).rows[0].paused_until,null);
  await archive(payload(fourthPhone,"message.received","still not sure what to do"));await unclearBot.kick();
  assert.ok((await pool.query("select paused_until from whatsapp_agent_chats where chat_key=$1",[chatKeys[3]])).rows[0].paused_until);
  const stale=await archive(payload(fourthPhone,"message.received","Looking for a barista"));await store.enqueue();
  const reset=await clearAgentPause(pool,{phone:fourthPhone,business,now:now()});
  assert.equal(reset.found,true);assert.equal(reset.stopped,false);
  assert.equal((await pool.query("select reason from whatsapp_agent_jobs where inbound_id=$1",[stale.inbound_id])).rows[0].reason,"admin_pause_cleared");
  await archive(payload(fourthPhone,"message.received","Looking for a barista"));await hiringBot.kick();
  assert.equal((await pool.query("select unclear_count from whatsapp_agent_chats where chat_key=$1",[chatKeys[3]])).rows[0].unclear_count,0);
  const stoppedReset=await clearAgentPause(pool,{phone:secondPhone,business,now:now()});
  assert.equal(stoppedReset.stopped,true);
  assert.equal(await messages.hasOptIn(secondPhone),false);
  await clearAgentPause(pool,{phone,business,now:now()});
  assert.equal((await store.snapshot(checkRow)).reason,"human_takeover");
  console.log("PASS greeting → hiring survives a restart; two unclear messages pause; private reset preserves STOP and manual takeover.");

  const onboardingStore=createAgentStore(pool,{business,secret,now});
  onboardingStore.agentBudget=async()=>true;onboardingStore.takeAnthropicCall=async()=>true;
  const originalRequest="Looking for a barista";
  const openingEvent=payload(fifthPhone,"message.received",originalRequest);
  await archive(openingEvent);
  const classifyInput=[];
  const classifier=input=>{
    classifyInput.push(input);
    return {...baseDecision,classification:"employer",action:"intake",request,language:input.language};
  };
  await bot("shadow",classifier,onboardingStore).kick();
  let languageChat=(await pool.query("select * from whatsapp_agent_chats where chat_key=$1",[chatKeys[4]])).rows[0];
  assert.equal(languageChat.language_onboarding.awaiting,true);
  assert.equal(languageChat.language_onboarding.pending,originalRequest);
  const welcome=(await pool.query("select text from whatsapp_messages where wa_id=$1 and type='agent_draft'",[fifthPhone])).rows;
  assert.equal(welcome.length,1);
  assert.equal(welcome[0].text,"Welcome to Serve Kuwait! Reply 1 for English / أرسل ٢ للعربية");
  await archive({...openingEvent,data:{...openingEvent.data,id:randomUUID()}});
  await bot("shadow",classifier,onboardingStore).kick();
  assert.equal((await pool.query("select 1 from whatsapp_messages where wa_id=$1 and type='agent_draft'",[fifthPhone])).rowCount,1);
  const afterRestart=createAgentStore(pool,{business,secret,now});
  afterRestart.agentBudget=async()=>true;afterRestart.takeAnthropicCall=async()=>true;
  await archive(payload(fifthPhone,"message.received","٢"));
  await bot("shadow",classifier,afterRestart).kick();
  assert.equal(classifyInput.at(-1).text,originalRequest);
  assert.equal(classifyInput.at(-1).language,"ar");
  languageChat=(await pool.query("select * from whatsapp_agent_chats where chat_key=$1",[chatKeys[4]])).rows[0];
  assert.equal(languageChat.language,"ar");assert.equal(languageChat.language_onboarding.chosen,true);
  assert.equal(languageChat.language_onboarding.pending,null);
  await archive(payload(fifthPhone,"message.received","Can you help with my ad?"));
  await bot("shadow",input=>({...baseDecision,language:input.language}),afterRestart).kick();
  assert.equal((await pool.query("select language from whatsapp_agent_chats where chat_key=$1",[chatKeys[4]])).rows[0].language,"ar");
  console.log("PASS new-chat welcome dedup, saved opening request, language selection across restart and persistent language.");

  const unfilled={...request,role:"Unfilled audit "+account.slice(0,6),salary_min:250,salary_max:250};
  const sourceBot=mode=>bot(mode,()=>({...baseDecision,classification:"employer",action:"intake",request:unfilled}));
  const sourceEvent=payload(sixthPhone,"message.received","Need someone for this unfilled position");
  const sourceInput=await archive(sourceEvent);
  await sourceBot("shadow").kick();
  let sourceRequest=(await pool.query("select * from employer_requests where source_message_id=$1",[sourceInput.inbound_id])).rows[0];
  assert.equal(sourceRequest.status,"open");assert.equal(sourceRequest.role,unfilled.role);
  let sourceDraft=(await pool.query("select * from whatsapp_messages where event_key=$1",
    [`agent-draft:${sourceInput.inbound_id}`])).rows[0];
  assert.equal(sourceDraft.raw.agent.sourcing,true);assert.equal(sourceDraft.raw.agent.handoff,false);
  assert.equal(sourceDraft.slack_alert_state,"pending");assert.equal(sourceDraft.raw.agent.matching.tier,"none");
  assert.doesNotMatch(sourceDraft.text,/\/a\//);
  assert.equal((await pool.query("select paused_until from whatsapp_agent_chats where chat_key=$1",[chatKeys[5]])).rows[0].paused_until,null);
  await archive({...sourceEvent,data:{...sourceEvent.data,id:randomUUID()}});
  await sourceBot("shadow").kick();
  assert.equal((await pool.query("select 1 from employer_requests where source_message_id=$1",[sourceInput.inbound_id])).rowCount,1);
  const liveInput=await archive(payload(sixthPhone,"message.received","Please keep looking for this position"));
  beforeAcceptance=async()=>{
    // Exercise the real claim query, restricted to this fixture draft.
    const queued=(await pool.query("select id from whatsapp_messages where event_key=$1",
      [`agent-draft:${liveInput.inbound_id}`])).rows[0];
    const restricted=createWhatsAppStore({query(sql,params){
      return sql.startsWith("with candidate as (")
        ?pool.query(sql.replace("select id from whatsapp_messages where ",
          "select id from whatsapp_messages where id=$1 and "),[queued.id])
        :pool.query(sql,params);
    }});
    assert.equal(await restricted.claimAlert(),null,"Live drafts must not reach Slack as sent before provider acceptance.");
  };
  await sourceBot("live").kick();
  beforeAcceptance=null;
  sourceDraft=(await pool.query("select * from whatsapp_messages where event_key=$1",
    [`agent-draft:${liveInput.inbound_id}`])).rows[0];
  assert.equal(sourceDraft.slack_alert_state,"pending","Live no-match results must alert Slack too.");
  assert.equal(sourceDraft.status,"sent");assert.equal(sourceDraft.raw.agent.sourcing,true);
  const greeting=await archive(payload(sixthPhone,"message.received","hi"));
  await sourceBot("shadow").kick();
  sourceRequest=(await pool.query("select * from employer_requests where source_message_id=$1",[greeting.inbound_id])).rows[0];
  assert.equal(sourceRequest.status,"open","A greeting must not silently close an open request.");
  sourceDraft=(await pool.query("select * from whatsapp_messages where event_key=$1",
    [`agent-draft:${greeting.inbound_id}`])).rows[0];
  assert.equal(sourceDraft.raw.agent.sourcing,false,"Do not repeat sourcing tags on unrelated greetings.");
  console.log("PASS open request saved with summary, deduplicated source alert in shadow/live, no pause, and status preserved.");

  const cookRequest={...empty(),role:"Cook audit "+account.slice(0,6),category:"kitchen"};
  const newRole=await archive(payload(sixthPhone,"message.received","Now I need a cook"));
  await bot("shadow",()=>({...baseDecision,classification:"employer",action:"intake",request:cookRequest})).kick();
  const confirmation=(await pool.query("select * from employer_requests where source_message_id=$1",[newRole.inbound_id])).rows[0];
  assert.equal(confirmation.status,"confirming");
  const confirmedStore=createAgentStore(pool,{business,secret,now});
  confirmedStore.agentBudget=async()=>true;confirmedStore.takeAnthropicCall=async()=>true;
  const confirmCalls=aiCalls,confirmationInput=await archive(payload(sixthPhone,"message.received","yes"));
  await bot("shadow",()=>{throw Error("Confirmation must not require the model");},confirmedStore).kick();
  assert.equal(aiCalls,confirmCalls);
  const afterConfirmation=(await pool.query("select * from employer_requests where source_message_id=$1",
    [confirmationInput.inbound_id])).rows[0];
  assert.equal(afterConfirmation.role,cookRequest.role);assert.equal(afterConfirmation.area,"Salmiya");
  assert.equal(afterConfirmation.company_name,unfilled.company_name);
  assert.equal(afterConfirmation.status,"open");
  console.log("PASS new-role reuse waits for confirmation across a restart, then resumes in the chosen language.");

  // Isolate global counters from the owner's real current-day usage.
  let budgetClock=new Date(Date.UTC(3000+Number.parseInt(account.slice(0,3),16),0,2,0));
  const budgetDay=usageDayFor(budgetClock);
  assert.equal((await pool.query("select 1 from whatsapp_agent_daily_usage where usage_day=$1",[budgetDay])).rowCount,0);
  ownedBudgetDays.push(budgetDay);
  const cap=createAgentBudget(pool,{now:()=>new Date(+budgetClock)});
  const reservations=await Promise.all(Array.from({length:12},()=>cap.take(3)));
  assert.equal(reservations.filter(Boolean).length,3);
  assert.equal((await pool.query("select calls from whatsapp_agent_daily_usage where usage_day=$1",[budgetDay])).rows[0].calls,3);
  await Promise.all([cap.available(3),cap.take(3),cap.available(3)]);
  assert.equal((await pool.query("select 1 from whatsapp_messages where event_key=$1",[`agent-daily-cap:${budgetDay}`])).rowCount,1);
  budgetClock=new Date(+budgetClock+24*HOURS);
  const tomorrow=usageDayFor(budgetClock);
  assert.equal((await pool.query("select 1 from whatsapp_agent_daily_usage where usage_day=$1",[tomorrow])).rowCount,0);
  ownedBudgetDays.push(tomorrow);
  assert.equal(await cap.take(3),true);
  budgetClock=new Date(+budgetClock+24*HOURS);
  const zeroDay=usageDayFor(budgetClock);
  assert.equal((await pool.query("select 1 from whatsapp_agent_daily_usage where usage_day=$1",[zeroDay])).rowCount,0);
  ownedBudgetDays.push(zeroDay);
  assert.equal(await cap.take(0),false);
  console.log("PASS global concurrent Anthropic cap, one queued notice per day, midnight reset and cap zero.");

  // The existing durable Slack queue also handles drafts. No real webhook.
  const scopedMessages=createWhatsAppStore({query(sql,params){
    return sql.startsWith("with candidate as (")
      ?pool.query(sql.replace("select id from whatsapp_messages where ",
        "select id from whatsapp_messages where (wa_id=any($1::text[]) or event_key=any($2::text[])) and "),
        [phones,ownedBudgetDays.map(day=>`agent-daily-cap:${day}`)])
      :pool.query(sql,params);
  }});
  const alerts=createSlackAlerts({enabled:true,webhookUrl:"https://hooks.slack.com/services/SYNTHETIC/ONLY/FAKE",
    store:scopedMessages,fetchImpl:async(url,options)=>{
      const body=JSON.parse(options.body);slackPayloads.push(body);
      return new Response("ok");
    }});
  const pendingDrafts=(await pool.query(`select count(*)::int n from whatsapp_messages
    where wa_id=any($1::text[]) and type='agent_draft' and slack_alert_state='pending'`,[phones])).rows[0].n;
  for(let i=0;i<10;i++)await alerts.kick();
  await alerts.stop();
  assert.ok(slackPayloads.some(p=>JSON.stringify(p).includes("would reply")));
  assert.ok(slackPayloads.some(p=>JSON.stringify(p).includes("<@U0CKX2WQ5DL>")));
  const sourcingAlerts=slackPayloads.filter(p=>p.text==="Open hiring request: candidates needed");
  const unfilledAlerts=sourcingAlerts.filter(p=>JSON.stringify(p).includes(unfilled.role));
  assert.equal(unfilledAlerts.length,2,"One sourcing alert per distinct no-match input, including live mode.");
  assert.ok(unfilledAlerts.every(p=>JSON.stringify(p).includes("<@U0CKX2WQ5DL>") && JSON.stringify(p).includes("250")));
  assert.ok(slackPayloads.some(p=>JSON.stringify(p).includes("sent:") && !JSON.stringify(p).includes("would reply")));
  assert.equal(slackPayloads.filter(p=>p.text.includes("daily Anthropic call cap reached")).length,2,
    "One cap notification on each of the two deliberately exhausted fixture days.");
  assert.equal((await pool.query(`select 1 from whatsapp_messages where wa_id=any($1::text[])
    and type='agent_draft' and slack_alert_state='sent'`,[phones])).rowCount,pendingDrafts);
  await store.finishDraft(liveDraft.id,"sent");
  assert.equal((await pool.query("select slack_alert_state from whatsapp_messages where id=$1",
    [liveDraft.id])).rows[0].slack_alert_state,"sent","Repeated completion cannot queue duplicate sent alerts.");
  assert.deepEqual((await pool.query(`select c.relname,a.attname,pg_get_expr(d.adbin,d.adrelid) as expr
    from pg_attrdef d join pg_attribute a on a.attrelid=d.adrelid and a.attnum=d.adnum
    join pg_class c on c.oid=d.adrelid where c.relname in ('ads','sample_jobs')
    order by c.relname,a.attname`)).rows,defaultsBefore);
  console.log("PASS mocked Slack delivers drafts and Ahmad hand-offs; existing table defaults remain unchanged.");
} finally {
  if(ownedBudgetDays.length){
    await pool.query("delete from whatsapp_messages where event_key=any($1::text[])",
      [ownedBudgetDays.map(day=>`agent-daily-cap:${day}`)]);
    await pool.query("delete from whatsapp_agent_daily_usage where usage_day=any($1::text[])",[ownedBudgetDays]);
  }
  if(ownsFixtures){
    await pool.query("delete from accounts where id=$1",[account]);
    await pool.query("delete from whatsapp_messages where wa_id=any($1::text[])",[phones]);
    await pool.query("delete from whatsapp_events where phone_key=$1",[telnyxKeys(config,phone).phoneKey]);
    await pool.query("delete from whatsapp_agent_chats where chat_key=any($1::text[])",[chatKeys]);
  }
  await pool.end();
}
