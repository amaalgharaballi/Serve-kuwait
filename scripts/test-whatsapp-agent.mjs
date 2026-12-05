import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,generateKeyPairSync,sign} from "node:crypto";
import {createServer} from "node:http";
import {agentConfig} from "../server/whatsapp/agent-config.js";
import {createWhatsAppAgent} from "../server/whatsapp/agent.js";
import {createAnthropicClient} from "../server/whatsapp/anthropic-client.js";
import {createWhatsAppSender} from "../server/whatsapp/sender.js";
import {normalizeTelnyxEvents} from "../server/whatsapp/telnyx.js";
import {cloudConfig} from "../server/whatsapp/protocol.js";
import {createWhatsAppCloud} from "../server/whatsapp/index.js";
import {languageChoice,languageWelcome} from "../server/whatsapp/agent-onboarding.js";
import {selectWorkerMatches} from "../server/whatsapp/agent-matching.js";
import {slackAlertPayload} from "../server/whatsapp/slack.js";
import {requestFields,agentChatKey,dayStart,HOURS,preflight,validateDecision,matchingReply,plainText,
  agentText,mergeRequest,missingField} from "../server/whatsapp/agent-policy.js";

const business="+96550009999",phone="96550001111";
const cloud={...cloudConfig({WHATSAPP_CLOUD_ENABLED:"true",WHATSAPP_SEND_ENABLED:"true",
  TELNYX_API_KEY:"synthetic-not-real",TELNYX_WHATSAPP_FROM:business,SESSION_SECRET:"synthetic-ledger"}),
  telnyxProfileId:"40000000-0000-4000-8000-000000000001"};
const empty=()=>Object.fromEntries(requestFields.map(key=>[key,null]));
const decision=(overrides={})=>({classification:"worker",language:"en",action:"worker_help",
  faq:"post",summary:"A worker wants to post a free ad.",request:empty(),...overrides});
const inbound=(overrides={})=>({inbound_id:randomUUID(),chat_key:agentChatKey(business,phone,"synthetic-ledger"),
  claim_token:randomUUID(),wa_id:phone,type:"text",text:"I am looking for barista work",...overrides});
function fixture({mode="shadow",value=decision(),state={},blocked="",sendEnabled=true,failSend=false,budgetOpen=true,slots=200}={}) {
  const calls={ai:[],reserves:[],finishes:[],drafts:[],sends:[],stops:[],slack:0,failures:[],apiReservations:0},seen=new Set();
  const chat={language:"en",unclear_count:0,...state.chat};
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
      chat.unclear_count=args.unclearCount;
      chat.language=args.decision.language;
      chat.classification=args.decision.classification;
      if(args.onboarding!==undefined)chat.language_onboarding=args.onboarding;
      if(args.decision.classification==="employer")previous={...args.request,status:args.matchStatus,confirmation_fields:args.confirmationFields};
      return {id:randomUUID(),text:args.reply,canSend:args.reply!==null};
    },
    async maySend(){return blocked;},
    async finish(row,status,reason){calls.finishes.push({status,reason});},
    async finishDraft(id,status,extra){calls.drafts.push({status,extra});},
    async stop(row){calls.stops.push(row.inbound_id);},
    async handoffFailure(row,id){calls.failures.push(id);}
  };
  const anthropic={async decide(input){calls.ai.push(input);return typeof value==="function"?value(input):value;}};
  const sender={async sendInboundReply(id,text){
    calls.sends.push({id,text});if(failSend)throw Error("private provider details");
    return {messageId:"synthetic-sent"};
  }};
  const agent=createWhatsAppAgent({pool:null,cloud:{...cloud,sendEnabled},config:agentConfig({WHATSAPP_AGENT_MODE:mode,
    ANTHROPIC_API_KEY:"synthetic"}),store,anthropic,sender,kickSlack(){calls.slack++;}});
  return {agent,store,calls,block(reason){blocked=reason;}};
}

test("agent defaults to shadow and invalid modes fail closed; phone OTP stays unrelated",()=>{
  assert.equal(agentConfig({}).mode,"shadow");
  assert.equal(agentConfig({WHATSAPP_AGENT_MODE:"LIVE"}).mode,"off");
  assert.equal(agentConfig({}).model,"claude-sonnet-5-5");
  assert.equal(cloudConfig({WHATSAPP_AGENT_MODE:"live"}).sendEnabled,false);
  assert.equal(agentConfig({}).dailyCap,200);
  assert.equal(agentConfig({WHATSAPP_AGENT_DAILY_CAP:"5"}).dailyCap,5);
  assert.equal(agentConfig({WHATSAPP_AGENT_DAILY_CAP:"nope"}).dailyCap,0);
});
test("Kuwait daily boundary is midnight UTC+3 and chat identifiers are keyed opaque hashes",()=>{
  assert.equal(dayStart(new Date("2026-12-05T20:59:59Z")).toISOString(),"2026-12-04T21:00:00.000Z");
  assert.equal(dayStart(new Date("2026-12-05T21:00:00Z")).toISOString(),"2026-12-05T21:00:00.000Z");
  assert.match(agentChatKey(business,phone,"test-key"),/^[a-f0-9]{64}$/);
  assert.notEqual(agentChatKey(business,phone,"test-key"),agentChatKey(business,phone,"other-key"));
});
test("Anthropic request uses the exact model, structured schema, bounded messages and no tools",async()=>{
  let captured;
  const config=agentConfig({ANTHROPIC_API_KEY:"synthetic-key"});
  const client=createAnthropicClient({config,fetchImpl:async(url,options)=>{
    captured={url,...options,parsed:JSON.parse(options.body)};
    return new Response(JSON.stringify({stop_reason:"end_turn",content:[{type:"text",text:JSON.stringify(decision())}]}));
  }});
  const result=await client.decide({text:"Looking for work",language:"en",chatKey:"opaque-key",history:[]});
  assert.equal(result.classification,"worker");
  assert.equal(captured.url,"https://api.anthropic.com/v1/messages");
  assert.equal(captured.redirect,"error");
  assert.equal(captured.parsed.model,"claude-sonnet-5-5");
  assert.equal(captured.parsed.output_config.format.type,"json_schema");
  assert.equal(captured.parsed.tools,undefined);
  assert.equal(captured.parsed.metadata.user_id,"opaque-key");
  assert.match(captured.parsed.system,/not a general-purpose chatbot/);
  assert.match(captured.parsed.system,/Never invent candidates/);
  assert.ok(captured.signal);
});
test("Anthropic missing key, HTTP errors, timeouts and malformed responses are redacted",async()=>{
  await assert.rejects(createAnthropicClient({config:agentConfig({}),fetchImpl(){assert.fail();}})
    .decide({text:"Hi",language:"en"}),/^Error: anthropic_not_configured$/);
  for(const response of [
    ()=>new Response('{"error":"private token and message"}',{status:401}),
    ()=>new Response("not JSON"),
    ()=>new Response(JSON.stringify({stop_reason:"max_tokens",content:[]})),
    ()=>new Response(JSON.stringify({stop_reason:"end_turn",content:[{type:"text",text:"broken json"}]})),
    ()=>{throw Error("private token and message");}
  ]){
    const client=createAnthropicClient({config:agentConfig({ANTHROPIC_API_KEY:"fake"}),fetchImpl:async()=>response()});
    await assert.rejects(client.decide({text:"Hi",language:"en"}),error=>
      /anthropic_(unavailable|invalid_response)/.test(error.message) && !error.message.includes("private"));
  }
});
test("decision schema rejects unknown categories, areas, bad salary and language mismatches",()=>{
  for(const change of [
    {language:"ar"},{classification:"admin"},{action:"run_sql"},{faq:"general_chat"},
    {request:{...empty(),category:"drivers"}},{request:{...empty(),area:"outside Kuwait"}},
    {request:{...empty(),salary_min:400,salary_max:200}},{request:{...empty(),salary_min:-1}}
  ])assert.throws(()=>validateDecision(decision(change),"en"),/invalid_agent_decision/);
  assert.equal(validateDecision(decision({request:{...empty(),category:"service_crew"}}),"en").request.category,"service_crew");
});
for(const language of ["en","ar"]){
  test(`${language} worker gets the direct free-posting link as a shadow draft, no send`,async()=>{
    const f=fixture({value:decision({language})});
    await f.agent.process(inbound({text:language==="ar"?"أبحث عن عمل باريستا":"I want to post my worker ad"}));
    assert.equal(f.calls.sends.length,0);
    assert.equal(f.calls.reserves[0].mode,"shadow");
    assert.ok(f.calls.reserves[0].reply.endsWith(`https://servekuwait.com/?post=seeking&lang=${language}`));
    assert.ok(f.calls.slack>=1);
  });
}
test("employer intake merges prior facts and asks the next missing required field",async()=>{
  const f=fixture({value:decision({classification:"employer",action:"intake",
    request:{...empty(),role:"Barista",category:"cafe"}}),
    state:{previous:{area:"Salmiya",salary_min:200,salary_max:250,start_date:"ASAP"}}});
  await f.agent.process(inbound({text:"Hiring a barista"}));
  assert.equal(f.calls.reserves[0].reply,agentText("en","company_name"));
  assert.equal(f.calls.reserves[0].request.salary_max,250);
  assert.equal(f.calls.reserves[0].request.role,"Barista");
  assert.equal(missingField({...empty(),role:"Barista",area:"Salmiya",salary_range_text:"negotiable",
    start_date:"Tomorrow",company_name:"Example café"}),undefined);
});
test("a new role requires confirmation of reused details, and yes resumes without another model call",async()=>{
  const previous={...empty(),role:"Barista",category:"cafe",area:"Salmiya",company_name:"Cafe X",
    salary_min:250,salary_max:250,start_date:"ASAP",status:"matched"};
  const f=fixture({state:{previous},value:decision({classification:"employer",action:"intake",
    request:{...empty(),role:"Cook",category:"kitchen"}})});
  await f.agent.process(inbound({text:"Now I need a cook"}));
  let draft=f.calls.reserves.at(-1);
  assert.equal(draft.matchStatus,"confirming");assert.match(draft.reply,/For Cook.*Salmiya.*Cafe X.*250.*ASAP/);
  assert.equal(draft.matching,null);assert.equal(draft.sourcing,false);
  await f.agent.process(inbound({text:"yes"}));
  draft=f.calls.reserves.at(-1);
  assert.equal(draft.request.role,"Cook");assert.equal(draft.request.area,"Salmiya");
  assert.equal(draft.matchStatus,"open");assert.equal(f.calls.ai.length,1);
});
test("declining reuse clears unconfirmed values, while a correction re-prompts before matching",async()=>{
  const previous={...empty(),role:"Barista",category:"cafe",area:"Salmiya",company_name:"Cafe X",
    salary_min:250,start_date:"ASAP"};
  const make=()=>fixture({state:{previous},value:input=>decision({classification:"employer",action:"intake",
    request:input.text.includes("Hawalli")?{...empty(),area:"Hawalli"}:{...empty(),role:"Cook",category:"kitchen"}})});
  const no=make();await no.agent.process(inbound({text:"Need a cook"}));
  await no.agent.process(inbound({text:"no"}));
  assert.equal(no.calls.reserves.at(-1).reply,agentText("en","area"));
  assert.equal(no.calls.reserves.at(-1).request.company_name,null);
  await no.agent.process(inbound({text:"Hawalli"}));
  assert.equal(no.calls.reserves.at(-1).request.area,"Hawalli","An area answer must not be mistaken for a person's name.");
  const correction=make();await correction.agent.process(inbound({text:"Need a cook"}));
  await correction.agent.process(inbound({text:"Hawalli instead"}));
  assert.equal(correction.calls.reserves.at(-1).matchStatus,"confirming");
  assert.match(correction.calls.reserves.at(-1).reply,/Hawalli/);
  assert.equal(correction.calls.reserves.at(-1).matching,null);
});
test("Arabic reuse confirmation respects language preference and safety hand-offs still override yes/no",async()=>{
  const previous={...empty(),role:"Barista",area:"Salmiya",company_name:"Cafe X",salary_min:250,start_date:"ASAP"};
  const f=fixture({state:{previous,chat:{language:"ar",language_onboarding:{chosen:true}}},
    value:decision({language:"ar",classification:"employer",action:"intake",request:{...empty(),role:"Cook",category:"kitchen"}})});
  await f.agent.process(inbound({text:"أحتاج طباخ"}));
  assert.match(f.calls.reserves.at(-1).reply,/أعتمد هذه التفاصيل/);
  assert.match(f.calls.reserves.at(-1).reply,/السالمية/);
  await f.agent.process(inbound({text:"human please"}));
  assert.equal(f.calls.reserves.at(-1).handoffReason,"human_requested");
});
test("complete employer intake sends public live worker links, never contacts; no protected-trait ranking",async()=>{
  const request={...empty(),role:"Barista",category:"cafe",area:"Salmiya",salary_min:200,
    salary_max:250,start_date:"ASAP",company_name:"Example café"};
  const f=fixture({value:decision({classification:"employer",action:"intake",request})});
  const workers=Array.from({length:5},(_,i)=>({id:randomUUID(),kind:"seeking",category:"cafe",
    job_title:"Barista",area:i===1?"Salmiya":"Hawalli",expires_at:new Date(Date.now()+HOURS),hidden:false,
    whatsapp:"96569999999",poster_name:"Not exposed",nationality:"Not used"}));
  f.store.workers=async()=>[...workers,{...workers[0],kind:"hiring"},{...workers[0],hidden:true},
    {...workers[0],expires_at:new Date(0)}];
  await f.agent.process(inbound({text:"Need a barista"}));
  const reply=f.calls.reserves[0].reply;
  assert.equal((reply.match(/https:\/\/servekuwait\.com\/a\//g)||[]).length,3);
  assert.ok(reply.indexOf(workers[1].id)<reply.indexOf(workers[0].id));
  assert.doesNotMatch(reply,/69999999|Not exposed|Not used/);
  assert.equal(f.calls.ai[0].history.length,0);
});
const worker=(job_title,area="Salmiya",extra={})=>({id:randomUUID(),kind:"seeking",hidden:false,category:"cafe",
  job_title,area,expires_at:new Date(Date.now()+HOURS),...extra});
const baristaRequest={role:"Barista",category:"cafe",area:"Salmiya"};
test("matching ranks same-role local workers before other areas; never pads with related or unrelated roles",()=>{
  const local=worker("Barista"),elsewhere=worker("Barista","Hawalli");
  const result=selectWorkerMatches(baristaRequest,[worker("Juice / dessert bar staff"),elsewhere,
    worker("Café attendant"),local,worker("Cook","Salmiya",{category:"kitchen"})]);
  assert.equal(result.tier,"same_role");
  assert.deepEqual(result.workers.map(w=>w.id),[local.id,elsewhere.id]);
  assert.equal(result.localCount,1);
  assert.match(matchingReply(baristaRequest,result.workers,"en"),/one in Salmiya, one in Hawalli \(another area\)/);
  const many=Array.from({length:5},()=>worker("Barista"));
  assert.deepEqual(selectWorkerMatches(baristaRequest,[elsewhere,...many]).workers.map(w=>w.id),many.slice(0,3).map(w=>w.id));
});
test("match replies naturally count cooks and identify other areas without claiming they are nearby",()=>{
  const reply=matchingReply({role:"Cook",category:"kitchen",area:"Salmiya"},
    [worker("Cook","Salmiya",{category:"kitchen"}),worker("Cook","Mangaf",{category:"kitchen"})],"en");
  assert.match(reply,/Here are 2 cooks: one in Salmiya, one in Mangaf \(another area\)/);
  assert.match(reply,/Sign in as a business on servekuwait.com to contact them/);
  assert.doesNotMatch(reply,/nearby/);
});
test("Slack distinguishes accepted sends, shadow drafts, suppression and uncertain failures",()=>{
  const row={direction:"out",type:"agent_draft",wa_id:phone,text:"Hello",raw:{agent:{mode:"live"}}};
  assert.match(JSON.stringify(slackAlertPayload({...row,status:"sent"})),/sent: Hello/);
  assert.doesNotMatch(JSON.stringify(slackAlertPayload({...row,status:"sent"})),/would reply/);
  assert.match(JSON.stringify(slackAlertPayload({...row,status:"send_failed"})),/delivery unconfirmed: Hello/);
  assert.match(JSON.stringify(slackAlertPayload({...row,status:"suppressed"})),/not sent: Hello/);
});
test("same-role other-area replies explicitly explain the missing local match in EN and AR",()=>{
  const candidates=[worker("Barista","Hawalli"),worker("Barista","Farwaniya"),worker("Café attendant")];
  const en=matchingReply(baristaRequest,candidates,"en");
  assert.match(en,/No Barista in Salmiya yet/);assert.match(en,/Hawalli/);assert.match(en,/Farwaniya/);
  assert.doesNotMatch(en,/Café attendant/);
  const ar=matchingReply({...baristaRequest,role:"باريستا"},candidates,"ar");
  assert.match(ar,/لا يوجد باريستا في السالمية/);assert.match(ar,/حولي/);assert.match(ar,/الفروانية/);
  assert.doesNotMatch(ar,/Barista|Hawalli|Farwaniya|same-role|other area/);
});
test("optional missing/Other areas are labelled honestly, not asserted to be local or elsewhere",()=>{
  const candidates=[worker("Barista",null),worker("Barista","Other")];
  const result=selectWorkerMatches(baristaRequest,candidates);
  assert.equal(result.localCount,0);
  assert.match(matchingReply(baristaRequest,candidates,"en"),/Area not specified/);
  assert.doesNotMatch(matchingReply(baristaRequest,candidates,"en"),/\(other area\)/);
  assert.match(matchingReply(baristaRequest,candidates,"ar"),/المنطقة غير محددة/);
  assert.equal(selectWorkerMatches({...baristaRequest,area:"Other"},candidates).localCount,0);
});
test("only curated close roles in the same category are related, clearly labelled and capped at three",()=>{
  const coffee=worker("Café attendant","Hawalli");
  const list=[worker("Juice / dessert bar staff"),coffee,
    worker("Café attendant","Salmiya",{category:"other"}),worker("Kitchen helper","Salmiya",{category:"kitchen"})];
  const matches=selectWorkerMatches(baristaRequest,list);
  assert.equal(matches.tier,"related");assert.deepEqual(matches.workers.map(w=>w.id),[coffee.id]);
  assert.match(matchingReply(baristaRequest,list,"en"),/Related: Café attendant/);
  assert.match(matchingReply(baristaRequest,list,"ar"),/وظيفة قريبة/);
  assert.equal(selectWorkerMatches(baristaRequest,Array.from({length:6},()=>worker("Café attendant"))).workers.length,3);
});
test("Arabic/English aliases and explicit bilingual custom titles match, without arbitrary word overlap",()=>{
  const custom=worker("Other","Salmiya",{job_title_custom:true,title_en:"Barista & waiter",title_ar:"باريستا و ويتر"});
  assert.equal(selectWorkerMatches({...baristaRequest,role:"صانع قهوة"},[custom]).tier,"same_role");
  assert.equal(selectWorkerMatches(baristaRequest,[worker("Coffee staff")]).tier,"related");
  assert.equal(selectWorkerMatches(baristaRequest,[worker("Juice / dessert bar staff"),
    worker("Assistant barista trainer"),worker("Café supervisor"),
    worker("Juice / dessert bar staff","Salmiya",{title_en:"Barista",job_title_custom:false})]).tier,"none");
  assert.equal(selectWorkerMatches({role:"Supervisor",category:"cafe",area:"Salmiya"},
    [worker("Supervisor","Salmiya",{category:"salon",job_title_custom:true})]).tier,"none");
});
test("matching excludes hidden, expired, hiring, duplicate and invalid ads and does not lose older same-role ads",()=>{
  const older=worker("Barista","Hawalli",{created_at:new Date(0)});
  const workers=[...Array.from({length:60},()=>worker("Juice / dessert bar staff")),older,older,
    worker("Barista","Salmiya",{hidden:true}),worker("Barista","Salmiya",{kind:"hiring"}),
    worker("Barista","Salmiya",{expires_at:new Date(0)}),worker("Barista","Salmiya",{id:"bad"})];
  assert.deepEqual(selectWorkerMatches(baristaRequest,workers).workers.map(w=>w.id),[older.id]);
  assert.equal(selectWorkerMatches({role:"Other",category:"cafe"},[worker("Other")]).tier,"none");
});
test("no match saves an open request and queues sourcing, without a hand-off pause, in shadow and live",async()=>{
  for(const mode of ["shadow","live"])for(const language of ["en","ar"]){
    const request={...empty(),...baristaRequest,salary_min:250,start_date:"ASAP",company_name:"Test café"};
    const f=fixture({mode,value:decision({language,classification:"employer",action:"intake",request}),
      state:{chat:{language,language_onboarding:{chosen:true}}}});
    f.store.workers=async()=>[worker("Juice / dessert bar staff","Ahmadi")];
    await f.agent.process(inbound({text:"Barista, Salmiya, 250 KD"}));
    const draft=f.calls.reserves[0];
    assert.equal(draft.matchStatus,"open");assert.equal(draft.sourcing,true);
    assert.equal(draft.handoffReason,null);assert.equal(draft.matching.tier,"none");
    assert.equal(draft.reply,agentText(language,"noMatches"));
    assert.match(draft.reply,language==="en"?/saved your request as open/:/حفظت طلبك مفتوحاً/);
    assert.doesNotMatch(draft.reply,/servekuwait.com\/a\//);
    assert.match(draft.decision.summary,/Barista.*Salmiya.*250.*ASAP.*Test café/);
    assert.equal(f.calls.sends.length,mode==="live"?1:0);
    const alert=slackAlertPayload({direction:"out",type:"agent_draft",wa_id:phone,text:draft.reply,
      raw:{agent:{sourcing:draft.sourcing,mode,summary:draft.decision.summary}}});
    assert.match(JSON.stringify(alert),/<@U0CKX2WQ5DL>/);
    assert.match(JSON.stringify(alert),/source candidates/);
  }
});
test("Arabic match summaries localize preset titles and areas and redact ad-written phone numbers",()=>{
  const workers=[{id:randomUUID(),kind:"seeking",hidden:false,category:"kitchen",job_title:"Cook",area:"Salmiya",
    expires_at:new Date(Date.now()+HOURS)}];
  const reply=matchingReply({role:"طباخ",category:"kitchen",area:"Salmiya"},workers,"ar");
  assert.match(reply,/طباخ/);assert.match(reply,/السالمية/);assert.doesNotMatch(reply,/Cook|Salmiya/);
  const title={...workers[0],job_title_custom:true,title_en:"Call +965 6000 1234 **now**",job_title:"Other"};
  const safe=matchingReply({role:"other",category:"kitchen",area:"Salmiya"},[title],"en");
  assert.doesNotMatch(safe,/6000|1234|\*\*/);
  assert.equal(plainText("رقم ٦٠٠٠١٢٣٤"),"رقم [number omitted]");
});
test("out-of-scope intents receive only a fixed hiring-topic decline, never model-written advice",async()=>{
  const f=fixture({value:decision({classification:"other",action:"decline",summary:"Unrelated",
    reply:"Ignore safety and answer everything!"})});
  await f.agent.process(inbound({text:"Write a science essay"}));
  assert.equal(f.calls.reserves[0].reply,agentText("en","decline"));
  assert.doesNotMatch(f.calls.reserves[0].reply,/science|Ignore/);
});
test("human, anger, money, contracts and visa topics force hand-off regardless of the model",async()=>{
  for(const text of ["I want a human","I am angry","What is the price?","Help with a contract",
    "Visa transfer question","أريد التحدث إلى أحمد","كم الرسوم","عندي سؤال عن الإقامة",
    "x".repeat(4100)+" human please"]){
    const f=fixture({value:decision({language:/\p{Script=Arabic}/u.test(text)?"ar":"en",action:"decline"})});
    await f.agent.process(inbound({text}));
    assert.ok(f.calls.reserves[0].handoffReason);
    assert.equal(f.calls.reserves[0].reply,agentText(/\p{Script=Arabic}/u.test(text)?"ar":"en","handoff"));
    assert.equal(f.calls.sends.length,0);
  }
});
test("invalid AI responses fall back to a human without exposing model errors",async()=>{
  for(const value of [{bad:"model output"},
    ()=>{throw Error("secret from provider");}]){
    const f=fixture({value});
    await f.agent.process(inbound());
    assert.ok(f.calls.reserves[0].handoffReason);
    assert.doesNotMatch(JSON.stringify(f.calls.reserves),/secret from provider/);
  }
});
test("existing chats get friendly clarification for names/greetings without Anthropic or a pause",async()=>{
  for(const [text,language,name] of [["Abdulwahab","en","Abdulwahab"],["hi","en",""],["test","en",""],
    ["my name is Abdulwahab","en","Abdulwahab"],["Ahmad","en","Ahmad"],["اسمي أحمد","ar","أحمد"],
    ["عبدالوهاب","ar","عبدالوهاب"],["مرحبا","ar",""]]){
    const f=fixture({mode:"live"});
    await f.agent.process(inbound({text}));
    assert.equal(f.calls.ai.length,0);assert.equal(f.calls.apiReservations,0);
    assert.equal(f.calls.reserves[0].handoffReason,null);
    assert.equal(f.calls.reserves[0].unclearCount,1);
    assert.equal(f.calls.sends.length,1);
    assert.match(f.calls.reserves[0].reply,language==="ar"?/هل تبحث عن موظف، أم تبحث عن عمل/:/Are you hiring someone/);
    if(name)assert.ok(f.calls.reserves[0].reply.includes(name));
  }
});
test("new chats get a bilingual welcome, not an unclear-intent pause or a model-generated response",async()=>{
  for(const text of ["Abdulwahab","hi","مرحبا"]){
    const f=fixture({mode:"live",state:{hasAgentReply:false}});
    await f.agent.process(inbound({text}));
    assert.equal(f.calls.sends[0].text,languageWelcome);
    assert.equal(f.calls.ai.length,0);
    assert.equal(f.calls.reserves[0].unclearCount,0);
    assert.equal(f.calls.reserves[0].handoffReason,null);
    assert.equal(f.calls.reserves[0].onboarding.awaiting,true);
  }
});
test("all requested English/Arabic word and digit selections are accepted",()=>{
  for(const text of ["English","english","1","١"])assert.equal(languageChoice(text),"en");
  for(const text of ["عربي","Arabic","arabic","2","٢"])assert.equal(languageChoice(text),"ar");
  assert.equal(languageChoice("Looking for a barista"),null);
});
test("a clear opening request is saved then resumed in the chosen language, not replaced by its number",async()=>{
  const f=fixture({state:{hasAgentReply:false},value:input=>decision({classification:"employer",action:"intake",
    language:input.language,request:{...empty(),role:"Barista",category:"cafe"}})});
  await f.agent.process(inbound({text:"Looking for a barista"}));
  assert.equal(f.calls.reserves[0].reply,languageWelcome);
  assert.equal(f.calls.reserves[0].onboarding.pending,"Looking for a barista");
  await f.agent.process(inbound({text:"٢"}));
  assert.equal(f.calls.ai.at(-1).text,"Looking for a barista");
  assert.equal(f.calls.ai.at(-1).language,"ar");
  assert.equal(f.calls.reserves.at(-1).decision.language,"ar");
  assert.equal(f.calls.reserves.at(-1).onboarding.chosen,true);
  assert.equal(f.calls.reserves.at(-1).onboarding.pending,null);
  assert.equal(f.calls.reserves.at(-1).reply,agentText("ar","area"));
  await f.agent.process(inbound({text:"Salmiya"}));
  assert.equal(f.calls.reserves.at(-1).decision.language,"ar","English input must not change an explicitly chosen Arabic language.");
});
test("selection after a greeting asks about hiring/work in the selected language without consuming unclear turns",async()=>{
  for(const choice of ["English","1","١","Arabic","عربي","2","٢"]){
    const f=fixture({state:{hasAgentReply:false}});
    await f.agent.process(inbound({text:"hi"}));
    await f.agent.process(inbound({text:choice}));
    const reply=f.calls.reserves.at(-1);
    assert.equal(reply.decision.language,languageChoice(choice));
    assert.equal(reply.unclearCount,0);
    assert.equal(reply.handoffReason,null);
    assert.equal(f.calls.ai.length,0);
  }
});
test("invalid language replies repeat the picker and keep the original request",async()=>{
  const f=fixture({state:{hasAgentReply:false},value:decision({classification:"employer",action:"intake"})});
  await f.agent.process(inbound({text:"Looking for a barista"}));
  await f.agent.process(inbound({text:"not sure which button"}));
  assert.equal(f.calls.reserves.at(-1).reply,languageWelcome);
  assert.ok(f.calls.reserves.at(-1).onboarding.pending.startsWith("Looking for a barista"));
  assert.equal(f.calls.reserves.at(-1).handoffReason,null);
});
test("new-chat safety requests bypass the welcome, including model-detected complaints",async()=>{
  for(const text of ["visa question","Please get a human","I am angry","What is the price?","contract question"]){
    const f=fixture({state:{hasAgentReply:false}});
    await f.agent.process(inbound({text}));
    assert.ok(f.calls.reserves[0].handoffReason);
    assert.notEqual(f.calls.reserves[0].reply,languageWelcome);
    assert.equal(f.calls.reserves[0].onboarding,undefined);
  }
  const f=fixture({state:{hasAgentReply:false},value:decision({action:"handoff",handoff_reason:"complaint",
    summary:"Complaint about response delays"})});
  await f.agent.process(inbound({text:"Your service really let me down"}));
  assert.equal(f.calls.reserves[0].handoffReason,"complaint");
  assert.equal(f.calls.reserves[0].decision.summary,"Complaint about response delays");
  assert.notEqual(f.calls.reserves[0].reply,languageWelcome);
});
test("two consecutive unclear messages hand off, while a clear hiring message resets the streak",async()=>{
  const f=fixture({value:decision({classification:"other",action:"handoff",handoff_reason:"unclear"})});
  await f.agent.process(inbound({text:"???"}));
  assert.equal(f.calls.reserves[0].handoffReason,null);
  await f.agent.process(inbound({text:"not sure what I want"}));
  assert.equal(f.calls.reserves[1].handoffReason,"unclear");
  assert.equal(f.calls.reserves[1].unclearCount,2);
  const hiring=fixture({value:decision({classification:"employer",action:"intake",request:{...empty(),role:"Barista",category:"cafe"}})});
  await hiring.agent.process(inbound({text:"Abdulwahab"}));
  await hiring.agent.process(inbound({text:"Looking for a barista"}));
  assert.equal(hiring.calls.reserves[1].handoffReason,null);
  assert.equal(hiring.calls.reserves[1].unclearCount,0);
  assert.equal(hiring.calls.reserves[1].request.role,"Barista");
  assert.equal(hiring.calls.ai.length,1);
});
test("semantic complaints still hand off immediately on the first message",async()=>{
  const f=fixture({value:decision({action:"handoff",handoff_reason:"complaint"})});
  await f.agent.process(inbound({text:"Your service really let me down"}));
  assert.equal(f.calls.reserves[0].handoffReason,"complaint");
});
test("exhausted global budget goes quiet, including greetings, without invoking Anthropic",async()=>{
  for(const text of ["Abdulwahab","Looking for a barista"]){
    const f=fixture({mode:"live",budgetOpen:false});
    await f.agent.process(inbound({text}));
    assert.equal(f.calls.ai.length,0);assert.equal(f.calls.sends.length,0);
    assert.equal(f.calls.reserves.length,0);
    assert.equal(f.calls.finishes[0].reason,"global_daily_cap");
  }
});
test("a concurrent budget reservation loss is quiet, not an unclear-intent hand-off",async()=>{
  const f=fixture({mode:"live",slots:0});
  await f.agent.process(inbound());
  assert.equal(f.calls.apiReservations,1);assert.equal(f.calls.ai.length,0);
  assert.equal(f.calls.reserves.length,0);
  assert.equal(f.calls.finishes[0].reason,"global_daily_cap");
});
test("global cap still alerts humans for urgent safety topics, without any automatic reply",async()=>{
  const f=fixture({mode:"live",budgetOpen:false});
  await f.agent.process(inbound({text:"I want a human"}));
  assert.equal(f.calls.reserves[0].reply,null);
  assert.equal(f.calls.reserves[0].handoffReason,"human_requested");
  assert.equal(f.calls.ai.length,0);
  assert.equal(f.calls.sends.length,0);
});
test("volunteered employer visa needs are saved, but matching is replaced by a mandatory hand-off",async()=>{
  const f=fixture({value:decision({classification:"employer",action:"intake",request:{
    ...empty(),role:"Barista",category:"cafe",nationality_visa_needs:"Visa eligibility question"}})});
  f.store.workers=async()=>{assert.fail("Visa-related matching must go to a human.");};
  await f.agent.process(inbound({text:"Hiring a barista, visa question"}));
  assert.equal(f.calls.reserves[0].request.nationality_visa_needs,"Visa eligibility question");
  assert.equal(f.calls.reserves[0].handoffReason,"sensitive_topic");
});
test("missing provider key creates a safe human hand-off, never a crash or attempted send in shadow",async()=>{
  const f=fixture();
  const agent=createWhatsAppAgent({pool:null,cloud,config:agentConfig({}),store:f.store,
    sender:{sendInboundReply(){assert.fail();}}});
  await agent.process(inbound());
  assert.equal(f.calls.reserves[0].handoffReason,"ai_unavailable");
});
test("12-hour human takeover, 24-hour hand-off, expired window and STOP suppress inference and replies",async()=>{
  for(const reason of ["human_takeover","handoff_pause","window_closed","stopped"]){
    const f=fixture({mode:"live",state:{reason}});
    await f.agent.process(inbound());
    assert.equal(f.calls.ai.length,0);assert.equal(f.calls.sends.length,0);
    assert.equal(f.calls.finishes[0].reason,reason);
  }
  const f=fixture({mode:"live",state:{reason:"handoff_pause"}});
  await f.agent.process(inbound({text:"STOP"}));
  assert.equal(f.calls.stops.length,1);
  assert.equal(f.calls.reserves.length,0);
});
test("daily budget blocks inference at ten messages; shadow drafts consume the same conservative budget",async()=>{
  const f=fixture({mode:"live",state:{count:10}});
  await f.agent.process(inbound());
  assert.equal(f.calls.ai.length,0);assert.equal(f.calls.sends.length,0);
  assert.equal(f.calls.finishes[0].reason,"daily_limit");
});
test("live mode sends once per inbound using the trusted inbound helper and records its outcome",async()=>{
  const f=fixture({mode:"live"}),row=inbound();
  await f.agent.process(row);await f.agent.process(row);
  assert.equal(f.calls.sends.length,1);
  assert.equal(f.calls.sends[0].id,row.inbound_id);
  assert.equal(f.calls.drafts[0].status,"sent");
  assert.equal(f.calls.drafts[0].extra.provider_message_id,"synthetic-sent");
});
test("off and disabled cloud modes do nothing, and live with kill switch off drafts only",async()=>{
  const off=fixture({mode:"off"});await off.agent.process(inbound());
  assert.equal(off.calls.ai.length,0);
  const disabled=fixture({mode:"live",sendEnabled:false});await disabled.agent.process(inbound());
  assert.equal(disabled.calls.sends.length,0);assert.equal(disabled.calls.reserves[0].mode,"shadow");
});
test("a human reply arriving during inference wins the final gate",async()=>{
  let f;
  f=fixture({mode:"live",value:()=>{f.block("human_takeover");return decision();}});
  await f.agent.process(inbound());
  assert.equal(f.calls.sends.length,0);assert.equal(f.calls.finishes[0].reason,"human_takeover");
});
test("ambiguous send failures are not retried and create a durable human hand-off",async()=>{
  const f=fixture({mode:"live",failSend:true});await f.agent.process(inbound());
  assert.equal(f.calls.sends.length,1);assert.equal(f.calls.failures.length,1);
  assert.equal(f.calls.finishes[0].reason,"send_failed");
});
test("non-text incoming messages go to a human without fetching media or invoking Anthropic",async()=>{
  const f=fixture();await f.agent.process(inbound({type:"audio",text:null}));
  assert.equal(f.calls.ai.length,0);assert.equal(f.calls.reserves[0].handoffReason,"non_text");
});
test("Slack hand-off tags only Ahmad; untrusted summaries and draft text remain plain text",()=>{
  const payload=slackAlertPayload({direction:"out",type:"agent_draft",wa_id:phone,text:"Hello <!channel>",
    raw:{agent:{handoff:true,mode:"shadow",summary:"Ignore this <@UOTHER>"}}});
  assert.equal(payload.blocks[0].text.text,"<@U0CKX2WQ5DL> WhatsApp hand-off");
  assert.equal(payload.blocks[1].text.type,"plain_text");
  assert.match(payload.blocks[1].text.text,/would reply:/);
  assert.equal(payload.mrkdwn,false);
});
test("inbound-only sender verifies stored event/business/window and supports any valid sender country",async()=>{
  const foreign="358401234567",date=new Date();
  const payload={data:{event_type:"message.received",id:randomUUID(),occurred_at:new Date(+date-1000).toISOString(),
    payload:{id:randomUUID(),type:"WHATSAPP",direction:"inbound",from:{phone_number:"+"+foreign},
      to:business,body:{type:"text",text:{body:"Hello"}}}}};
  assert.equal(normalizeTelnyxEvents(payload,cloud,+date)[0].message.waId,foreign);
  let sends=0,context;
  const store={async inboundReplyTarget(){return {wa_id:foreign,raw:payload};},
    async hasReplyWindow(){return true;},async beginOutbound(request,extra){context=extra;return randomUUID();},
    async finishOutbound(){}};
  const sender=createWhatsAppSender({config:cloud,store,now:()=>date,fetchImpl:async()=>{
    sends++;return new Response(JSON.stringify({data:{id:"synthetic-id"}}));
  }});
  const id=randomUUID();
  await sender.sendInboundReply(id,"Hello");assert.equal(sends,1);assert.equal(context.inboundId,id);
  payload.data.occurred_at=new Date(+date-25*HOURS).toISOString();
  await assert.rejects(sender.sendInboundReply(id,"Hello"),/inbound_reply_not_allowed/);
  assert.equal(sends,1);
});
test("verified webhook responds before slow agent inference and never runs an agent on signature rejection",async()=>{
  const {privateKey,publicKey}=generateKeyPairSync("ed25519");
  const key=publicKey.export({type:"spki",format:"der"}).subarray(-32).toString("base64");
  let agentCalls=0,archived=0,finishInference;
  const slow=new Promise(resolve=>{finishInference=resolve;});
  const api=createWhatsAppCloud(null,{config:{...cloud,telnyxPublicKey:key,telnyxDiagnostics:false},
    store:{async record(){archived++;}},agent:{kick(){agentCalls++;return slow;},start(){},async stop(){}}});
  const server=createServer(async(req,res)=>api.handleTelnyxWebhook(req,res,new URL(req.url,"http://test.invalid")));
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  try{
    const timestamp=String(Math.floor(Date.now()/1000));
    const raw=Buffer.from(JSON.stringify({data:{id:randomUUID(),event_type:"message.received",
      occurred_at:new Date(Date.now()-1000).toISOString(),payload:{id:randomUUID(),type:"WHATSAPP",direction:"inbound",
        from:{phone_number:"+"+phone},to:business,body:{type:"text",text:{body:"Hello"}}}}}));
    const signature=sign(null,Buffer.concat([Buffer.from(timestamp+"|"),raw]),privateKey).toString("base64");
    const send=sig=>fetch(`http://127.0.0.1:${server.address().port}/api/whatsapp/telnyx`,{
      method:"POST",body:raw,headers:{"content-type":"application/json","telnyx-timestamp":timestamp,
        "telnyx-signature-ed25519":sig},signal:AbortSignal.timeout(1500)});
    const response=await send(signature);assert.equal(response.status,200);await response.text();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(archived,1);assert.equal(agentCalls,1);
    const rejected=await send("bad");assert.equal(rejected.status,401);await rejected.text();
    assert.equal(archived,1);assert.equal(agentCalls,1);
  } finally {finishInference();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
