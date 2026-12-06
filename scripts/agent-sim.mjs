// Development-only conversation simulator for the WhatsApp recruiter agent.
// Runs the real Anthropic model with FAKE workers and NO database, Slack,
// Telnyx or sends of any kind. Safe to run in the Replit workspace shell:
//   node scripts/agent-sim.mjs "hi" "I need a barista in Salmiya"
//   node scripts/agent-sim.mjs --lang=ar "أبي باريستا في السالمية"
//   node scripts/agent-sim.mjs --workers=none "Need a pet groomer in Jahra"
// Each argument is one user turn; replies, tool calls and the scrubbed final
// text are printed so the prompt can be tuned.
import {randomUUID} from "node:crypto";
import {agentConfig} from "../server/whatsapp/agent-config.js";
import {createAnthropicClient} from "../server/whatsapp/anthropic-client.js";
import {selectWorkerMatches} from "../server/whatsapp/agent-matching.js";
import {AREAS, CATEGORIES} from "../public/config.js";
import {localizedAdTitle, localizedAdArea} from "../public/ad-labels.js";
import {requestFields, mergeRequest, cleanRequestFields, scrubReply, plainText,
  handoffReasons} from "../server/whatsapp/agent-policy.js";

assert(process.env.ANTHROPIC_API_KEY,"Set ANTHROPIC_API_KEY (run inside the Replit workspace).");
assert(!["1","true"].includes(process.env.REPLIT_DEPLOYMENT),"Never run in a deployment.");
function assert(ok,message){if(!ok){console.error(message);process.exit(1);}}

const args=process.argv.slice(2);
const lang=args.find(a=>a.startsWith("--lang="))?.slice(7) || "en";
const workerSet=args.find(a=>a.startsWith("--workers="))?.slice(10) || "default";
const turns=args.filter(a=>!a.startsWith("--"));
assert(turns.length,"Give at least one user message as an argument.");

const mk=(job_title,area,extra={})=>({id:randomUUID(),kind:"seeking",hidden:false,category:"cafe",
  job_title,area,expires_at:new Date(Date.now()+86400000),created_at:new Date(Date.now()-3*86400000),
  experience_band:"1-3",languages_spoken:["en"],salary:"250 KD",can_transfer:"ready",
  description:"Hardworking and reliable, available immediately.",...extra});
const sets={
  none:[],
  default:[
    mk("Barista","Salmiya"),mk("Barista","Hawalli"),mk("Café attendant","Salmiya"),
    mk("Cook","Salmiya",{category:"kitchen"}),mk("Cook","Farwaniya",{category:"kitchen"}),
    mk("Assistant cook","Hawalli",{category:"kitchen"}),mk("Waiter","Kuwait City",{category:"restaurant"}),
    mk("Cleaner (commercial)","Ahmadi",{category:"cleaning"}),mk("Nail technician","Salmiya",{category:"salon"}),
    mk("Juice / dessert bar staff","Salmiya")
  ]
};
const workers=sets[workerSet] ?? sets.default;

const config=agentConfig(process.env);
const client=createAnthropicClient({config});
const history=[];
const state={previous:{}};
let calls=0;

async function execute(name,input={}){
  console.log(`  ⚙ ${name}(${JSON.stringify(input)})`);
  if(name==="get_request"){
    const previous=Object.fromEntries(requestFields.map(key=>[key,state.previous[key]??null]));
    return {found:!!state.previous.role,request:previous,status:state.previous.status || null};
  }
  if(name==="search_workers"){
    const base=state.previous.role?mergeRequest(state.previous,{}):Object.fromEntries(requestFields.map(k=>[k,null]));
    const role=plainText(String(input.role || ""),80,false);
    if(!role)return {error:"role_required"};
    const request={...base,role,area:AREAS.includes(input.area)?input.area:null,
      category:CATEGORIES.some(c=>c.key===input.category)?input.category:base.category};
    const selection=selectWorkerMatches(request,workers);
    if(selection.tier==="out_of_scope")
      return {tier:"out_of_scope",candidates:[],note:"We do not cover this kind of role. Decline politely."};
    const names={en:"English",ar:"Arabic",hi:"Hindi",ur:"Urdu",tl:"Tagalog",ml:"Malayalam",bn:"Bengali",ne:"Nepali",si:"Sinhala",ta:"Tamil"};
    const bands={"0-1":"under 1 year","1-3":"1-3 years","3-5":"3-5 years","5+":"5+ years"};
    return {tier:selection.tier,
      candidates:selection.workers.map(w=>({
        title:plainText(localizedAdTitle(w,lang),80,false),
        area:w.area && w.area!=="Other"?plainText(localizedAdArea(w.area,lang),60,false):null,
        experience:bands[w.experience_band] || null,
        languages:Array.isArray(w.languages_spoken) && w.languages_spoken.length?w.languages_spoken.map(c=>names[c] || c):null,
        asking_salary:w.salary?plainText(w.salary,60,false):null,
        visa:w.can_transfer==="ready"?"transferable":w.can_transfer==="needs_release"?"needs release":null,
        about:w.description?plainText(w.description,160):null,
        posted:String(w.created_at).slice(0,10),
        link:`https://servekuwait.com/a/${w.id}?lang=${lang}`})),
      note:selection.tier==="related"?"Closely related roles, not exact matches. Say so honestly."
        :selection.tier==="none"?"No match right now. Be honest, call save_request, and say the team will look.":""};
  }
  if(name==="save_request"){
    state.previous=mergeRequest(state.previous,cleanRequestFields(input));
    return {saved:true,request:state.previous};
  }
  if(name==="handoff"){
    const reason=handoffReasons.includes(input.reason)?input.reason:"sensitive_topic";
    console.log(`  🚩 HANDOFF → ${reason}: ${plainText(input.summary,200)}`);
    return {ok:true,note:"Team notified. Close with one short polite line."};
  }
  if(name==="create_worker_ad"){
    // Simulator stand-in: no database. Mirrors the live tool's two-step shape.
    if(input.confirmed===true && state.workerAdPreviewedTurn===state.turn)
      input={...input,confirmed:false};
    if(input.confirmed!==true){
      state.workerAdPreviewedTurn=state.turn;
      console.log(`  📋 AD PREVIEW → ${plainText(input.poster_name,60)} · ${plainText(input.job_title,60)} · ${plainText(input.area||"no area",40)}`);
      return {ok:true,preview:{name:input.poster_name,job:input.job_title,area:input.area||null,
        asking_salary:input.asking_salary?`${input.asking_salary} KD`:null,runs_for:"30 days, free, renewable"},
        note:"Not published yet. Show the worker exactly these details in chat as one short summary, mention it's free for 30 days and that we'll check in on this number when it expires, and ask for a clear yes before calling create_worker_ad again with confirmed=true."};
    }
    const id="00000000-0000-4000-8000-00000000ad01";
    console.log(`  ✅ AD PUBLISHED → ${plainText(input.poster_name,60)} · ${plainText(input.job_title,60)}`);
    return {published:true,id,title:input.job_title,area:input.area||null,
      link:`https://servekuwait.com/a/${id}?lang=en`,
      note:"Published. Send the link, say it runs 30 days free, and that they can edit or remove it any time by signing in on the site with this WhatsApp number."};
  }
  return {error:"unknown_tool"};
}

for(const turn of turns){
  state.turn=(state.turn || 0)+1;
  console.log(`\n👤 ${turn}`);
  const reply=await client.converse({language:lang,history,text:turn,chatKey:"sim",
    execute,take:async()=>{calls++;return calls<=25;}});
  const scrubbed=scrubReply(reply);
  if(scrubbed!==reply.trim())console.log(`  ✂ scrubbed from: ${reply}`);
  console.log(`🤖 ${scrubbed}`);
  history.push({role:"user",content:turn},{role:"assistant",content:scrubbed});
}
console.log(`\n(${calls} API calls, saved request: ${JSON.stringify(state.previous)})`);
