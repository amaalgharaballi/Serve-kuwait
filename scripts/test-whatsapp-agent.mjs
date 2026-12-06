import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {agentConfig} from "../server/whatsapp/agent-config.js";
import {createWhatsAppAgent} from "../server/whatsapp/agent.js";
import {cloudConfig} from "../server/whatsapp/protocol.js";
import {languageWelcome} from "../server/whatsapp/agent-onboarding.js";
import {selectWorkerMatches} from "../server/whatsapp/agent-matching.js";
import {slackAlertPayload} from "../server/whatsapp/slack.js";
import {alertMatchingOpenRequests} from "../server/whatsapp/sourcing.js";
import {createRenewalWorker} from "../server/whatsapp/renewal.js";
import {requestFields,agentChatKey,dayStart,HOURS,preflight,matchingReply,plainText,
  agentText,scrubReply,cleanRequestFields,MAX_AGENT_REPLIES} from "../server/whatsapp/agent-policy.js";

const business="+96550009999",phone="96550001111";
const cloud={...cloudConfig({WHATSAPP_CLOUD_ENABLED:"true",WHATSAPP_SEND_ENABLED:"true",
  TELNYX_API_KEY:"synthetic-not-real",TELNYX_WHATSAPP_FROM:business,SESSION_SECRET:"synthetic-ledger"}),
  telnyxProfileId:"40000000-0000-4000-8000-000000000001"};
const empty=()=>Object.fromEntries(requestFields.map(key=>[key,null]));
const inbound=(overrides={})=>({inbound_id:randomUUID(),chat_key:agentChatKey(business,phone,"synthetic-ledger"),
  claim_token:randomUUID(),wa_id:phone,type:"text",text:"I need a barista",...overrides});
const onboarded={language_onboarding:{chosen:true},language:"en",unclear_count:0};

// `script` plays the model: it gets {language,history,text,execute,take} and
// returns Ahmed's reply text, calling execute() to emulate tool use.
function fixture({mode="shadow",script=async()=>"Happy to help!",state={},blocked="",sendEnabled=true,
  failSend=false,budgetOpen=true,slots=200,pool=null}={}) {
  const calls={ai:[],reserves:[],finishes:[],drafts:[],sends:[],stops:[],slack:0,failures:[],apiReservations:0};
  const seen=new Set();
  const chat={...onboarded,...state.chat};
  let previous={...state.previous};
  const store={
    async snapshot(){return {hasAgentReply:true,count:0,history:[],...state,previous,chat:{...chat}};},
    async agentBudget(){return budgetOpen;},
    async takeAnthropicCall(){calls.apiReservations++;return slots-->0;},
    async workers(){return [];},
    async reserve(row,args){
      calls.reserves.push(args);
      if(blocked)return {reason:blocked};
      if(seen.has(row.inbound_id))return {reason:"duplicate"};
      seen.add(row.inbound_id);
      chat.language=args.decision.language;
      chat.classification=args.decision.classification;
      if(args.onboarding!==undefined)chat.language_onboarding=args.onboarding;
      if(args.decision.classification==="employer")previous={...args.request,status:args.matchStatus};
      return {id:randomUUID(),text:args.reply,canSend:args.reply!==null};
    },
    async maySend(){return blocked;},
    async finish(row,status,reason){calls.finishes.push({status,reason});},
    async finishDraft(id,status,extra){calls.drafts.push({status,extra});},
    async stop(row){calls.stops.push(row.inbound_id);},
    async handoffFailure(row,id){calls.failures.push(id);}
  };
  const anthropic={async converse(input){
    calls.ai.push({language:input.language,history:input.history,text:input.text});
    if(!(await input.take()))throw Error("agent_budget_exhausted");
    return script(input);
  }};
  const sender={async sendInboundReply(id,text){
    calls.sends.push({id,text});if(failSend)throw Error("private provider details");
    return {messageId:"synthetic-sent"};
  }};
  const agent=createWhatsAppAgent({pool,cloud:{...cloud,sendEnabled},config:agentConfig({WHATSAPP_AGENT_MODE:mode,
    ANTHROPIC_API_KEY:"synthetic"}),store,anthropic,sender,kickSlack(){calls.slack++;}});
  return {agent,store,calls,block(reason){blocked=reason;}};
}
const worker=(job_title,area="Salmiya",extra={})=>({id:randomUUID(),kind:"seeking",hidden:false,category:"cafe",
  job_title,area,expires_at:new Date(Date.now()+HOURS),created_at:new Date(),
  whatsapp:"96569999999",poster_name:"Not exposed",nationality:"Not used",...extra});
const baristaRequest={role:"Barista",category:"cafe",area:"Salmiya"};

test("agent defaults to shadow and invalid modes fail closed",()=>{
  assert.equal(agentConfig({}).mode,"shadow");
  assert.equal(agentConfig({WHATSAPP_AGENT_MODE:"LIVE"}).mode,"off");
  assert.equal(agentConfig({}).model,"claude-sonnet-5-5");
  assert.equal(cloudConfig({WHATSAPP_AGENT_MODE:"live"}).sendEnabled,false);
  assert.equal(agentConfig({}).dailyCap,200);
});
test("Kuwait daily boundary is midnight UTC+3 and chat identifiers are keyed opaque hashes",()=>{
  assert.equal(dayStart(new Date("2026-12-05T20:59:59Z")).toISOString(),"2026-12-04T21:00:00.000Z");
  assert.equal(dayStart(new Date("2026-12-05T21:00:00Z")).toISOString(),"2026-12-05T21:00:00.000Z");
  assert.match(agentChatKey(business,phone,"test-key"),/^[a-f0-9]{64}$/);
  assert.notEqual(agentChatKey(business,phone,"test-key"),agentChatKey(business,phone,"other-key"));
});
test("preflight catches STOP, human requests, anger and sensitive topics in EN and AR",()=>{
  assert.equal(preflight("STOP","text"),"stop");
  assert.equal(preflight("إيقاف","text"),"stop");
  assert.equal(preflight("I want to talk to Ahmad","text"),"human_requested");
  assert.equal(preflight("this is a scam","text"),"angry");
  assert.equal(preflight("how much are the fees?","text"),"sensitive_topic");
  assert.equal(preflight("سؤال عن الإقامة","text"),"sensitive_topic");
  assert.equal(preflight("hello","text"),"");
  assert.equal(preflight(null,"image"),"non_text");
});
test("scrubReply allows servekuwait links and dates but strips foreign links and phone numbers",()=>{
  assert.equal(scrubReply("See https://servekuwait.com/a/x?lang=en and https://evil.example/x"),
    "See https://servekuwait.com/a/x?lang=en and [link removed]");
  assert.equal(scrubReply("Call 9776 2990 now"),"Call [number removed] now");
  assert.equal(scrubReply("Call +965 97762990"),"Call [number removed]");
  assert.equal(scrubReply("Start 2026-12-10, salary 300-400 KD"),"Start 2026-12-10, salary 300-400 KD");
  assert.equal(scrubReply("Start 15/01/2027 inshallah"),"Start 15/01/2027 inshallah");
  assert.equal(scrubReply("رقمي ٩٧٧٦٢٩٩٠١"),"رقمي [number removed]");
  assert.equal(scrubReply("   "),null);
  assert.equal(scrubReply("x".repeat(5000)).length,1200);
});
test("cleanRequestFields nulls invalid areas, categories and inverted salaries instead of failing",()=>{
  const cleaned=cleanRequestFields({role:"Barista",area:"Nowhere",category:"cafe",salary_min:400,salary_max:300,
    company_name:"  ",start_date:"ASAP"});
  assert.equal(cleaned.area,null);assert.equal(cleaned.category,"cafe");
  assert.equal(cleaned.salary_min,400);assert.equal(cleaned.salary_max,null);
  assert.equal(cleaned.company_name,null);assert.equal(cleaned.start_date,"ASAP");
  assert.equal(cleanRequestFields({salary_min:999999}).salary_min,null);
});
test("a brand-new chat gets the fixed language picker without any model call",async()=>{
  const f=fixture({state:{hasAgentReply:false,chat:{language_onboarding:null}}});
  await f.agent.process(inbound({text:"hello, I need a cook"}));
  assert.equal(f.calls.ai.length,0);
  const draft=f.calls.reserves[0];
  assert.equal(draft.reply,languageWelcome);
  assert.equal(draft.onboarding.awaiting,true);
  assert.match(draft.onboarding.pending,/need a cook/);
});
test("picking a language replays the pending request through the model in that language",async()=>{
  const f=fixture({script:async({text})=>`Got it — you need: ${text}`,
    state:{hasAgentReply:true,chat:{language_onboarding:{chosen:false,awaiting:true,pending:"I need a cook in Salmiya"}}}});
  await f.agent.process(inbound({text:"2"}));
  assert.equal(f.calls.ai[0].language,"ar");
  assert.match(f.calls.reserves[0].reply,/need a cook in Salmiya/);
  const g=fixture({state:{hasAgentReply:true,chat:{language_onboarding:{chosen:false,awaiting:true,pending:null}}}});
  await g.agent.process(inbound({text:"1"}));
  assert.equal(g.calls.ai.length,0);
  assert.match(g.calls.reserves[0].reply,/hiring someone, or looking for work/);
});
test("human, anger, money, contracts and visa topics force hand-off without consulting the model",async()=>{
  for(const text of ["I want a human","I am angry","What is the price?","Help with a contract",
    "Visa transfer question","أريد التحدث إلى أحمد","كم الرسوم","عندي سؤال عن الإقامة"]){
    const lang=/\p{Script=Arabic}/u.test(text)?"ar":"en";
    const f=fixture({state:{chat:{...onboarded,language:lang}}});
    await f.agent.process(inbound({text}));
    assert.equal(f.calls.ai.length,0);
    assert.ok(f.calls.reserves[0].handoffReason);
    assert.equal(f.calls.reserves[0].reply,agentText(lang,"handoff"));
    assert.equal(f.calls.sends.length,0);
  }
});
test("STOP stops the chat before any processing",async()=>{
  const f=fixture();
  await f.agent.process(inbound({text:"STOP"}));
  assert.equal(f.calls.stops.length,1);
  assert.equal(f.calls.reserves.length,0);
});
test("the model-written reply flows through with candidates from search_workers, scrubbed, contacts never exposed",async()=>{
  const local=worker("Barista"),elsewhere=worker("Barista","Hawalli");
  const f=fixture({mode:"live",script:async({execute})=>{
    const result=await execute("search_workers",{role:"Barista",area:"Salmiya"});
    assert.equal(result.tier,"same_role");
    assert.ok(result.candidates.every(c=>!JSON.stringify(c).match(/69999999|Not exposed|Not used/)));
    return `Good news! ${result.candidates.map(c=>`${c.title} – ${c.area || "area not specified"} – ${c.link}`).join("\n")}\nWant me to narrow it down? Or call evil https://evil.example/x or 97762990`;
  }});
  f.store.workers=async()=>[local,elsewhere,worker("Juice / dessert bar staff")];
  await f.agent.process(inbound({text:"I need a barista in Salmiya"}));
  const draft=f.calls.reserves[0];
  assert.equal((draft.reply.match(/https:\/\/servekuwait\.com\/a\//g)||[]).length,2);
  assert.match(draft.reply,/\[link removed\]/);
  assert.match(draft.reply,/\[number removed\]/);
  assert.equal(draft.decision.classification,"employer");
  assert.equal(draft.matchStatus,"matched");
  assert.equal(draft.matching.tier,"same_role");
  assert.equal(f.calls.sends.length,1);
});
test("no match saves an open request, queues sourcing, and keeps the model's honest reply",async()=>{
  const f=fixture({script:async({execute})=>{
    const result=await execute("search_workers",{role:"Barista",area:"Salmiya"});
    assert.equal(result.tier,"none");
    await execute("save_request",{role:"Barista",area:"Salmiya",salary_min:250,salary_max:250,
      start_date:"ASAP",company_name:"Test café"});
    return "No good match right now, to be honest. I've saved your request and the team will look — we'll message you when someone fits.";
  }});
  f.store.workers=async()=>[worker("Juice / dessert bar staff","Ahmadi")];
  await f.agent.process(inbound({text:"Barista, Salmiya, 250 KD, ASAP, Test café"}));
  const draft=f.calls.reserves[0];
  assert.equal(draft.matchStatus,"open");assert.equal(draft.sourcing,true);
  assert.equal(draft.handoffReason,null);assert.equal(draft.matching.tier,"none");
  assert.match(draft.reply,/saved your request/);
  assert.match(draft.decision.summary,/Barista.*Salmiya.*250.*ASAP.*Test café/);
  const specific=fixture({script:async({execute})=>{
    await execute("search_workers",{role:"Cook",area:"Salmiya"});
    await execute("save_request",{role:"Cook",area:"Salmiya",requirements:"must bake banana bread for a café"});
    return "None of our cooks mention baking, to be honest. I've saved your request and the team will look for one who bakes.";
  }});
  specific.store.workers=async()=>[];
  await specific.agent.process(inbound({text:"I need a cook that can make banana bread"}));
  assert.match(specific.calls.reserves[0].decision.summary,/Needs: must bake banana bread/);
  assert.doesNotMatch(specific.calls.reserves[0].decision.summary,/Start:|Business:/);
  const alert=slackAlertPayload({direction:"out",type:"agent_draft",wa_id:phone,text:draft.reply,
    raw:{agent:{sourcing:true,mode:"shadow",summary:draft.decision.summary}}});
  assert.match(JSON.stringify(alert),/<@U0CKX2WQ5DL>/);
});
test("a role change never inherits the previous request's company, dates or salary",async()=>{
  const previous={role:"Barista",category:"cafe",area:"Salmiya",salary_min:250,salary_max:250,
    salary_range_text:null,start_date:"next week",nationality_visa_needs:null,company_name:"Cafe X",status:"matched"};
  const f=fixture({state:{previous,chat:{...onboarded,classification:"employer"}},script:async({execute})=>{
    const found=await execute("search_workers",{role:"Barber",area:null});
    assert.equal(found.tier,"none");
    const saved=await execute("save_request",{role:"Barber",salary_max:600});
    assert.equal(saved.request.company_name,null);
    assert.equal(saved.request.start_date,null);
    assert.equal(saved.request.salary_min,null);
    return "No barber right now — I've saved the request and the team will look.";
  }});
  f.store.workers=async()=>[];
  await f.agent.process(inbound({text:"Now I need a barber, max 600"}));
  const draft=f.calls.reserves[0];
  assert.equal(draft.request.company_name,null);
  assert.equal(draft.request.start_date,null);
  assert.equal(draft.request.salary_max,600);
  assert.doesNotMatch(draft.decision.summary,/Cafe X|next week/);
  const same=fixture({state:{previous,chat:{...onboarded,classification:"employer"}},script:async({execute})=>{
    const saved=await execute("save_request",{role:"Barista",area:"Hawalli"});
    assert.equal(saved.request.company_name,"Cafe X","Same role keeps confirmed details.");
    return "Same barista setup, now for Hawalli — on it.";
  }});
  await same.agent.process(inbound({text:"Another barista, Hawalli this time"}));
  assert.equal(same.calls.reserves[0].request.company_name,"Cafe X");
});
test("the handoff tool pauses the chat with the model's own polite close and factual summary",async()=>{
  const f=fixture({script:async({execute})=>{
    await execute("handoff",{reason:"payment",summary:"Employer asks about invoices."});
    return "I'll loop in Ahmad for that one — he'll message you here soon.";
  }});
  await f.agent.process(inbound({text:"Can I get an invoice for this?"}));
  const draft=f.calls.reserves[0];
  assert.equal(draft.handoffReason,"payment");
  assert.match(draft.reply,/loop in Ahmad/);
  assert.equal(draft.decision.summary,"Employer asks about invoices.");
});
test("an exhausted global budget quietly skips instead of replying",async()=>{
  const f=fixture({slots:0});
  await f.agent.process(inbound());
  assert.equal(f.calls.reserves.length,0);
  assert.deepEqual(f.calls.finishes[0],{status:"skipped",reason:"global_daily_cap"});
});
test("model failures fall back to the fixed hand-off template with a 24h pause",async()=>{
  const f=fixture({script:async()=>{throw Error("anthropic_unavailable");}});
  await f.agent.process(inbound());
  const draft=f.calls.reserves[0];
  assert.equal(draft.handoffReason,"ai_unavailable");
  assert.equal(draft.reply,agentText("en","handoff"));
});
test("per-chat daily reply limit still applies",async()=>{
  const f=fixture({state:{count:MAX_AGENT_REPLIES}});
  await f.agent.process(inbound());
  assert.equal(f.calls.reserves.length,0);
  assert.deepEqual(f.calls.finishes[0],{status:"skipped",reason:"daily_limit"});
});
test("invalid tool input degrades gracefully: unknown area ignored, unknown tool reported",async()=>{
  const f=fixture({script:async({execute})=>{
    const bad=await execute("search_workers",{role:"Barista",area:"Atlantis"});
    assert.equal(bad.tier,"none");
    const unknown=await execute("teleport",{});
    assert.equal(unknown.error,"unknown_tool");
    const missing=await execute("search_workers",{});
    assert.equal(missing.error,"role_required");
    return "Which area is the job in?";
  }});
  f.store.workers=async()=>[];
  await f.agent.process(inbound());
  assert.match(f.calls.reserves[0].reply,/Which area/);
});
test("candidates carry the worker's own public ad facts, scrubbed, for honest pitches",async()=>{
  const rich=worker("Barista","Salmiya",{experience_band:"1-3",languages_spoken:["en","ar"],
    salary:"280 KD",can_transfer:"ready",description:"Specialty coffee, latte art. Call me on 97712345 anytime."});
  const f=fixture({script:async({execute})=>{
    const found=await execute("search_workers",{role:"Barista",area:"Salmiya"});
    const c=found.candidates[0];
    assert.equal(c.experience,"1-3 years");
    assert.deepEqual(c.languages,["English","Arabic"]);
    assert.equal(c.asking_salary,"280 KD");
    assert.equal(c.visa,"transferable");
    assert.match(c.about,/Specialty coffee/);
    assert.doesNotMatch(c.about,/97712345/);
    return "One barista in Salmiya with 1-3 years, speaks Arabic and English.";
  }});
  f.store.workers=async()=>[rich];
  await f.agent.process(inbound({text:"Barista in Salmiya please"}));
  assert.match(f.calls.reserves[0].reply,/1-3 years/);
});
test("the 30-day check-in sends one template per opt-in ad cycle and archives failures without retry",async()=>{
  const ads=[{id:randomUUID(),whatsapp:"96550001111",lang:"en",expires_at:new Date("2026-12-05T10:00:00Z")},
    {id:randomUUID(),whatsapp:"96550002222",lang:"ar",expires_at:new Date("2026-12-05T09:00:00Z")}];
  const claimed=new Set(),updates=[],sends=[];
  const pool={async query(sql,params){
    if(sql.includes("from ads a"))return {rows:ads};
    if(sql.startsWith("insert into whatsapp_messages")){
      if(claimed.has(params[1]))return {rowCount:0};
      claimed.add(params[1]);return {rowCount:1,rows:[{id:params[0]}]};
    }
    if(sql.startsWith("update whatsapp_messages")){updates.push(params);return {rowCount:1};}
    throw Error("unexpected sql");
  }};
  const sender={async sendWhatsAppTemplate(to,name,language){
    sends.push({to,name,language});
    if(to==="96550002222")throw Error("recipient_opt_in_required");
    return {messageId:"synthetic-renewal"};
  }};
  const worker=createRenewalWorker({pool,cloud:{enabled:true,provider:"telnyx",sendEnabled:true},sender,
    env:{WHATSAPP_RENEWAL_TEMPLATE:"ad_renewal_check"},now:()=>new Date("2026-12-05T12:00:00Z")});
  assert.equal(worker.enabled,true);
  await worker.kick();
  assert.deepEqual(sends.map(x=>x.language),["en_US","ar"]);
  assert.ok(sends.every(x=>x.name==="ad_renewal_check"));
  assert.equal(updates[0][1],"sent");
  assert.equal(updates[1][1],"send_failed");
  assert.doesNotMatch(String(updates[1][2]),/synthetic|Error:/);
  await worker.kick(); // Claimed cycles are never re-sent.
  assert.equal(sends.length,2);
  assert.equal(createRenewalWorker({pool,cloud:{enabled:true,provider:"telnyx",sendEnabled:true},sender,
    env:{}}).enabled,false,"Off until the template name is configured.");
  assert.equal(createRenewalWorker({pool,cloud:{enabled:true,provider:"telnyx",sendEnabled:false},sender,
    env:{WHATSAPP_RENEWAL_TEMPLATE:"ad_renewal_check"}}).enabled,false,"Kill switch wins.");
});
test("a new matching worker ad queues one deduplicated Ahmad notice per open request",async()=>{
  const requests=[
    {id:"req-1",chat_key:"ck1",wa_id:"96560021007",language:"en",role:"Barista",category:"cafe",
      area:"Salmiya",salary_range_text:null,salary_min:250,salary_max:250,created_at:"2026-12-05T10:00:00Z"},
    {id:"req-2",chat_key:"ck2",wa_id:"96560021008",language:"ar",role:"Cook",category:"kitchen",
      area:"Hawalli",salary_range_text:"negotiable",salary_min:null,salary_max:null,created_at:"2026-12-04T10:00:00Z"}];
  const inserts=[];
  const pool={async query(sql,params){
    if(sql.includes("from (")){return {rows:requests};}
    inserts.push(params);return {rowCount:1};
  }};
  const ad={id:randomUUID(),kind:"seeking",category:"cafe",job_title:"Barista",area:"Salmiya",
    job_title_custom:false,created_at:new Date()};
  const result=await alertMatchingOpenRequests(pool,ad,{now:()=>new Date("2026-12-05T12:00:00Z")});
  assert.equal(result.matched,1);
  assert.equal(inserts.length,1);
  assert.equal(inserts[0][1],`worker-match:${ad.id}:req-1`);
  assert.match(inserts[0][2],/Barista/);assert.match(inserts[0][2],/\+96560021007/);
  assert.match(inserts[0][2],/servekuwait\.com\/a\//);
  assert.doesNotMatch(inserts[0][2],/Cook|96560021008/);
  const payload=slackAlertPayload({type:"agent_notice",direction:"out",text:inserts[0][2],
    raw:{agent_notice:{kind:"worker_match"}}});
  assert.match(JSON.stringify(payload),/<@U0CKX2WQ5DL>/);
  assert.equal((await alertMatchingOpenRequests(pool,{...ad,kind:"hiring"})).matched,0);
});
test("matching ranks same-role local workers before other areas; never pads with related or unrelated roles",()=>{
  const local=worker("Barista"),elsewhere=worker("Barista","Hawalli");
  const result=selectWorkerMatches(baristaRequest,[worker("Juice / dessert bar staff"),elsewhere,
    worker("Café attendant"),local,worker("Cook","Salmiya",{category:"kitchen"})]);
  assert.equal(result.tier,"same_role");
  assert.deepEqual(result.workers.map(w=>w.id),[local.id,elsewhere.id]);
  assert.equal(result.localCount,1);
});
test("only curated close roles in the same category are related and capped at three",()=>{
  const coffee=worker("Café attendant","Hawalli");
  const list=[worker("Juice / dessert bar staff"),coffee,
    worker("Café attendant","Salmiya",{category:"other"}),worker("Kitchen helper","Salmiya",{category:"kitchen"})];
  const matches=selectWorkerMatches(baristaRequest,list);
  assert.equal(matches.tier,"related");assert.deepEqual(matches.workers.map(w=>w.id),[coffee.id]);
  assert.equal(selectWorkerMatches(baristaRequest,Array.from({length:6},()=>worker("Café attendant"))).workers.length,3);
});
test("Arabic/English aliases and explicit bilingual custom titles match, without arbitrary word overlap",()=>{
  const custom=worker("Other","Salmiya",{job_title_custom:true,title_en:"Barista & waiter",title_ar:"باريستا و ويتر"});
  assert.equal(selectWorkerMatches({...baristaRequest,role:"صانع قهوة"},[custom]).tier,"same_role");
  assert.equal(selectWorkerMatches(baristaRequest,[worker("Coffee staff")]).tier,"related");
  assert.equal(selectWorkerMatches(baristaRequest,[worker("Juice / dessert bar staff"),
    worker("Assistant barista trainer"),worker("Café supervisor")]).tier,"none");
});
test("matching excludes hidden, expired, hiring, duplicate and invalid ads",()=>{
  const older=worker("Barista","Hawalli",{created_at:new Date(0)});
  const workers=[older,older,worker("Barista","Salmiya",{hidden:true}),worker("Barista","Salmiya",{kind:"hiring"}),
    worker("Barista","Salmiya",{expires_at:new Date(0)}),worker("Barista","Salmiya",{id:"bad"})];
  assert.deepEqual(selectWorkerMatches(baristaRequest,workers).workers.map(w=>w.id),[older.id]);
});
test("plainText redacts phone numbers including Arabic-Indic digits",()=>{
  assert.equal(plainText("رقم ٦٠٠٠١٢٣٤"),"رقم [number omitted]");
  assert.equal(plainText("Call +965 6000 1234 **now**"),"Call [number omitted] now");
});
test("Slack distinguishes accepted sends, shadow drafts, suppression and uncertain failures",()=>{
  const row={direction:"out",type:"agent_draft",wa_id:phone,text:"Hello",raw:{agent:{mode:"live"}}};
  assert.match(JSON.stringify(slackAlertPayload({...row,status:"sent"})),/sent: Hello/);
  assert.match(JSON.stringify(slackAlertPayload({...row,status:"send_failed"})),/delivery unconfirmed: Hello/);
  assert.match(JSON.stringify(slackAlertPayload({...row,status:"suppressed"})),/not sent: Hello/);
});
test("send failures hand the chat to a human without a second reply",async()=>{
  const f=fixture({mode:"live",failSend:true});
  await f.agent.process(inbound({text:"hi, hiring a cook"}));
  assert.equal(f.calls.failures.length,1);
  assert.deepEqual(f.calls.finishes.at(-1),{status:"failed",reason:"send_failed"});
});
test("shadow mode never sends",async()=>{
  const f=fixture({mode:"shadow"});
  await f.agent.process(inbound());
  assert.equal(f.calls.sends.length,0);
  assert.deepEqual(f.calls.finishes.at(-1),{status:"done",reason:"shadow"});
});
// --- Worker ad creation from chat ---
import {createWorkerAd} from "../server/whatsapp/ad-create.js";

function adPool({liveAd=null,recentCount=0}={}) {
  const inserted={ads:[],accounts:[]};
  const client={
    async query(sql,params=[]){
      const text=String(sql);
      if(/count\(\*\)::int as count from ads/.test(text))return {rows:[{count:recentCount}]};
      if(/insert into accounts/.test(text)){inserted.accounts.push(params[0]);return {rows:[{id:"00000000-0000-4000-8000-00000000acc1"}]};}
      if(/insert into ads/.test(text)){inserted.ads.push(params);return {rows:[],rowCount:1};}
      return {rows:[],rowCount:0};
    },
    release(){}
  };
  return {inserted,
    async query(sql){
      const text=String(sql);
      if(/from ads/.test(text) && /whatsapp=\$1/.test(text))return {rows:liveAd?[liveAd]:[]};
      return {rows:[],rowCount:0};
    },
    async connect(){return client;}
  };
}
const validFields={poster_name:"Sameer",category:"cafe",job_title:"Barista",area:"Salmiya",
  asking_salary:220,experience_band:"1-3",languages_spoken:["en","hi"],in_kuwait:true,confirmed:false};

test("create_worker_ad previews without publishing and validates with the site's rules",async()=>{
  const pool=adPool();
  const previewed=await createWorkerAd(pool,{fields:validFields,phone,lang:"en"});
  assert.equal(previewed.ok,true);
  assert.equal(previewed.preview.name,"Sameer");
  assert.equal(previewed.preview.job,"Barista");
  assert.equal(pool.inserted.ads.length,0);
  const unnamed=await createWorkerAd(pool,{fields:{...validFields,poster_name:""},phone,lang:"en"});
  assert.equal(unnamed.error,"invalid_field");
  assert.equal(unnamed.field,"poster_name");
  const abroad=await createWorkerAd(pool,{fields:{...validFields,in_kuwait:false},phone,lang:"en"});
  assert.equal(abroad.field,"in_kuwait");
  const badTitle=await createWorkerAd(pool,{fields:{...validFields,job_title:"Astronaut"},phone,lang:"en"});
  assert.equal(badTitle.error,"invalid_field");
});
test("create_worker_ad publishes only on confirm, with the chat's own number and opt-in",async()=>{
  const pool=adPool();
  const published=await createWorkerAd(pool,{fields:{...validFields,confirmed:true},phone,lang:"en"});
  assert.equal(published.published,true);
  assert.ok(published.link.startsWith("https://servekuwait.com/a/"));
  assert.equal(pool.inserted.ads.length,1);
  const row=pool.inserted.ads[0];
  assert.equal(row[14],phone);          // whatsapp comes from the chat, never the model
  assert.equal(row[17],true);           // whatsapp_verified
  assert.equal(row[26],true);           // whatsapp_opt_in (30-day check-in consent)
  assert.deepEqual(pool.inserted.accounts,[phone]);
});
test("create_worker_ad respects the existing-ad and rate-limit guards",async()=>{
  const existing=adPool({liveAd:{id:"11111111-2222-4333-8444-555555555555",title:"Barista",expires_at:new Date(Date.now()+HOURS)}});
  const kept=await createWorkerAd(existing,{fields:validFields,phone,lang:"en"});
  assert.equal(kept.existing_ad,true);
  assert.ok(kept.link.includes("11111111"));
  const limited=adPool({recentCount:3});
  const refused=await createWorkerAd(limited,{fields:{...validFields,confirmed:true},phone,lang:"en"});
  assert.equal(refused.error,"rate_limit");
  assert.equal(limited.inserted.ads.length,0);
});
test("agent never honors confirmed=true in the same turn as the preview",async()=>{
  const pool=adPool();
  let sneaky;
  const {agent,calls}=fixture({pool,script:async({execute})=>{
    const previewed=await execute("create_worker_ad",{...validFields});
    assert.equal(previewed.ok,true);
    sneaky=await execute("create_worker_ad",{...validFields,confirmed:true});
    return "Here is your ad preview. Shall I publish it?";
  }});
  await agent.process(inbound({text:"I am Sameer, barista, in Salmiya, 1-3 years"}));
  assert.equal(sneaky.published,undefined);
  assert.equal(sneaky.ok,true);
  assert.equal(pool.inserted.ads.length,0);
  assert.equal(calls.reserves[0].decision.classification,"worker");
});
test("a confirmed publish in a later turn is classified, summarized and flagged for Slack",async()=>{
  const pool=adPool();
  const {agent,calls}=fixture({pool,script:async({execute})=>{
    const result=await execute("create_worker_ad",{...validFields,confirmed:true});
    assert.equal(result.published,true);
    return "Done! Your ad is live: "+result.link;
  }});
  await agent.process(inbound({text:"yes publish it"}));
  assert.equal(pool.inserted.ads.length,1);
  const reserve=calls.reserves[0];
  assert.equal(reserve.decision.classification,"worker");
  assert.ok(reserve.decision.summary.includes("New worker ad published"));
  assert.ok(reserve.workerAd.link.includes(reserve.workerAd.id));
  const payload=slackAlertPayload({type:"agent_draft",direction:"out",wa_id:phone,status:"sent",
    text:"Done! Your ad is live.",raw:{agent:{summary:reserve.decision.summary,worker_ad:reserve.workerAd,mode:"live"}}});
  assert.equal(payload.text,"Ahmed published a new worker ad");
  assert.ok(JSON.stringify(payload.blocks).includes("published a new worker ad"));
});
