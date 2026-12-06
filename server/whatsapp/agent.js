import { agentConfig } from "./agent-config.js";
import { createAgentStore } from "./agent-store.js";
import { createAnthropicClient } from "./anthropic-client.js";
import { languagePlan, languageWelcome } from "./agent-onboarding.js";
import { selectWorkerMatches, sameRole } from "./agent-matching.js";
import { AREAS, CATEGORIES } from "../../public/config.js";
import { localizedAdTitle, localizedAdArea } from "../../public/ad-labels.js";
import { MAX_AGENT_REPLIES, languageFor, preflight, mergeRequest, requestFields,
  cleanRequestFields, scrubReply, handoffReasons, agentText, plainText, clarifyingReply } from "./agent-policy.js";
import { createWorkerAd } from "./ad-create.js";

const LANGUAGE_NAMES={en:"English",ar:"Arabic",hi:"Hindi",ur:"Urdu",tl:"Tagalog",
  ml:"Malayalam",bn:"Bengali",ne:"Nepali",si:"Sinhala",ta:"Tamil"};
const EXPERIENCE_LABELS={"0-1":"under 1 year","1-3":"1-3 years","3-5":"3-5 years","5+":"5+ years"};

export function createWhatsAppAgent({pool,cloud,config=agentConfig(),store,anthropic,sender,kickSlack=()=>{}}) {
  const enabled=cloud.enabled && cloud.provider==="telnyx" && config.mode!=="off";
  store ||= createAgentStore(pool,{business:cloud.telnyxFrom,secret:cloud.ledgerSecret});
  anthropic ||= createAnthropicClient({config});
  let running=null,timer,stopped=false,reportedSchema=false;
  async function process(row) {
    if(!enabled || stopped)return;
    try {
      const forced=preflight(row.text,row.type);
      if (forced==="stop") {
        await store.stop(row);await store.finish(row,"skipped","stopped");return;
      }
      const state=await store.snapshot(row);
      if (state.reason) {await store.finish(row,"skipped",state.reason);return;}
      const plan=languagePlan(state,row.text);
      const lang=plan.language || languageFor(row.text,state.chat?.language);
      if (state.count>=MAX_AGENT_REPLIES && !forced) {
        await store.finish(row,"skipped","daily_limit");return;
      }
      const quietForCap=!(await store.agentBudget(config.dailyCap));
      if(quietForCap){
        kickSlack();
        if(!forced || forced==="unclear"){
          await store.finish(row,"skipped","global_daily_cap");return;
        }
      }
      // The recruiter conversation records its side effects here. Every tool
      // input is validated server-side; the model never sees contact fields.
      const trace={handoff:null,request:null,saved:false,searches:[],requirements:null,workerAd:null,workerAdPreviewed:false};
      // Details from an earlier request never silently follow a different role:
      // once the role changes, the working request starts clean and only holds
      // what this conversation's messages supplied.
      const requestBase=role=>trace.request ||
        (role && state.previous.role && !sameRole(role,state.previous.role)
          ? mergeRequest({},{}) : mergeRequest(state.previous,{}));
      async function execute(name,input={}) {
        if(name==="get_request"){
          const previous=Object.fromEntries(requestFields.map(key=>[key,state.previous[key]??null]));
          return {found:!!state.previous.role,request:previous,status:state.previous.status || null};
        }
        if(name==="search_workers"){
          const role=plainText(String(input.role || ""),80,false);
          if(!role)return {error:"role_required"};
          const base=requestBase(role);
          const request={...base,role,
            area:AREAS.includes(input.area)?input.area:null,
            category:CATEGORIES.some(c=>c.key===input.category)?input.category:base.category};
          trace.request=request;
          const selection=selectWorkerMatches(request,await store.workers(request));
          trace.searches.push({request,tier:selection.tier,worker_ids:selection.workers.map(w=>w.id)});
          if(selection.tier==="out_of_scope")
            return {tier:"out_of_scope",candidates:[],note:"We do not cover this kind of role. Decline politely."};
          return {tier:selection.tier,
            candidates:selection.workers.map(w=>({
              title:plainText(localizedAdTitle(w,lang),80,false),
              area:w.area && w.area!=="Other"?plainText(localizedAdArea(w.area,lang),60,false):null,
              experience:EXPERIENCE_LABELS[w.experience_band] || null,
              languages:Array.isArray(w.languages_spoken) && w.languages_spoken.length
                ? w.languages_spoken.map(code=>LANGUAGE_NAMES[code] || code) : null,
              asking_salary:w.salary?plainText(w.salary,60,false):null,
              visa:w.can_transfer==="ready"?"transferable":w.can_transfer==="needs_release"?"needs release":null,
              about:w.description?plainText(w.description,160):null,
              posted:String(w.created_at).slice(0,10),
              link:`https://servekuwait.com/a/${w.id}?lang=${lang}`})),
            note:selection.tier==="related"?"Closely related roles, not exact matches. Say so honestly."
              :selection.tier==="none"?"No match right now. Be honest, call save_request, and say the team will look.":""};
        }
        if(name==="save_request"){
          const cleaned=cleanRequestFields(input);
          trace.request=mergeRequest(requestBase(cleaned.role),cleaned);
          trace.saved=true;
          if(typeof input.requirements==="string" && input.requirements.trim())
            trace.requirements=plainText(input.requirements,200,false);
          return {saved:true,request:trace.request,requirements:trace.requirements};
        }
        if(name==="create_worker_ad"){
          // confirmed=true is never honored in the same model turn as the
          // preview: the worker's yes must arrive as a later message.
          const fields={...input};
          if(fields.confirmed===true && trace.workerAdPreviewed)fields.confirmed=false;
          const result=await createWorkerAd(pool,{fields,phone:row.wa_id,lang});
          if(result.ok && result.preview)trace.workerAdPreviewed=true;
          if(result.published)trace.workerAd={id:result.id,title:result.title,area:result.area,link:result.link};
          return result;
        }
        if(name==="handoff"){
          trace.handoff={reason:handoffReasons.includes(input.reason)?input.reason:"sensitive_topic",
            summary:plainText(input.summary,500)};
          return {ok:true,note:"Team notified. Close with one short polite line."};
        }
        return {error:"unknown_tool"};
      }
      let reply=null,reason="",summary="",onboarding;
      if (forced) {
        // Regex safety rails never depend on the model.
        reason=["human_requested","angry","sensitive_topic"].includes(forced)?forced:"sensitive_topic";
        reply=agentText(lang,"handoff");
        summary=`Needs a human: ${forced}. ${plainText(row.text,350)}`;
      } else if (plan.kind==="welcome") {
        onboarding=plan.update;
        reply=languageWelcome;
        summary="New chat: asked for English or Arabic.";
      } else {
        const text=plan.kind==="selected"?plan.text:plainText(row.text,4000,false);
        if(plan.kind==="selected")onboarding=plan.update;
        if(plan.kind==="selected" && !text){
          reply=clarifyingReply(lang);
          summary="Language selected; asked whether hiring or looking for work.";
        } else {
          const take=async()=>{
            const allowed=await store.takeAnthropicCall(config.dailyCap);
            kickSlack();
            return allowed;
          };
          try {
            reply=scrubReply(await anthropic.converse({language:lang,history:state.history,
              text:plainText(text,4000,false),chatKey:row.chat_key,execute,take}));
            if(!reply)throw Error("anthropic_invalid_response");
            reason=trace.handoff?.reason || "";
            summary=trace.handoff?.summary || "";
          } catch(error) {
            if(error?.message==="agent_budget_exhausted" && !trace.saved && !trace.handoff){
              await store.finish(row,"skipped","global_daily_cap");return;
            }
            reason=trace.handoff?.reason || "ai_unavailable";
            reply=agentText(lang,"handoff");
            summary=trace.handoff?.summary || `AI unavailable; human review needed. ${plainText(text,350)}`;
          }
        }
      }
      // Derive the hiring-request record and Slack context from the tool trace.
      const request=trace.request ? mergeRequest({},trace.request) : mergeRequest(state.previous,{});
      const search=trace.searches[trace.searches.length-1];
      const employer=trace.saved || trace.searches.length>0;
      const worker=Boolean(trace.workerAd || trace.workerAdPreviewed);
      const classification=worker?"worker":employer?"employer":state.chat?.classification || "other";
      let matchStatus=state.previous.status || "collecting",matching=null,sourcing=false;
      if(search){
        matching={tier:search.tier,worker_ids:search.worker_ids};
        matchStatus=search.worker_ids.length?"matched":search.tier==="out_of_scope"?"out_of_scope":"open";
        if(matchStatus==="open" && !reason){
          sourcing=true;
          const salary=request.salary_range_text || `${request.salary_min ?? "?"}–${request.salary_max ?? request.salary_min ?? "?"} KD/month`;
          summary=`Open hiring request: ${plainText(request.role,80)} · ${plainText(request.area,60)} · Salary: ${plainText(salary,80,false)}`+
            (trace.requirements?` · Needs: ${trace.requirements}`:"")+
            (request.start_date?` · Start: ${plainText(request.start_date,80)}`:"")+
            (request.company_name?` · Business: ${plainText(request.company_name,120)}`:"");
        }
      } else if(trace.saved)matchStatus="collecting";
      if(trace.workerAd && !reason)
        summary=`New worker ad published by Ahmed: ${plainText(trace.workerAd.title,80)}`+
          (trace.workerAd.area?` · ${plainText(trace.workerAd.area,60)}`:"")+
          ` · ${trace.workerAd.link}`;
      if(!summary)summary=`${classification}: ${plainText(reply,300)}`;
      const decision={classification,language:lang,summary:plainText(summary,500),request};
      const finalReply=quietForCap?null:reply;
      const deliveryMode=config.mode==="live" && !cloud.sendEnabled ? "shadow" : config.mode;
      const draft=await store.reserve(row,{reply:finalReply,decision,request,mode:deliveryMode,
        handoffReason:reason || null,unclearCount:0,onboarding,matchStatus,matching,sourcing,
        workerAd:trace.workerAd,confirmationFields:[]});
      if (draft.reason) {await store.finish(row,"skipped",draft.reason);return;}
      kickSlack();
      if (deliveryMode==="shadow" || !draft.canSend) {
        await store.finish(row,"done",deliveryMode==="shadow"?"shadow":"daily_limit");return;
      }
      // Recheck after inference/draft creation, immediately before sending.
      const blocked=await store.maySend(row,!!reason);
      if (blocked) {
        await store.finishDraft(draft.id,"suppressed",{suppression:blocked});
        await store.finish(row,"skipped",blocked);return;
      }
      try {
        const result=await sender.sendInboundReply(row.inbound_id,draft.text);
        await store.finishDraft(draft.id,"sent",{provider_message_id:result.messageId});
        kickSlack();
        await store.finish(row,"done","sent");
      } catch {
        // The sender archives rejection/ambiguity and never retries. Do not
        // expose provider exceptions or generate a second reply.
        await store.handoffFailure(row,draft.id);
        kickSlack();
        await store.finish(row,"failed","send_failed");
      }
    } catch {
      await store.finish(row,"failed","processing_failed").catch(()=>{});
      console.error("WhatsApp agent processing failed");
    }
  }
  async function drain() {
    await store.enqueue();
    for(let n=0;n<10 && !stopped;n++) {
      const row=await store.claim();if(!row)return;
      await process(row);
    }
  }
  function kick() {
    if (!enabled || stopped || running) return;
    running=drain().catch(error=>{
      if (error.code==="42P01") {
        if(!reportedSchema){console.warn("WhatsApp agent schema pending; processing paused");reportedSchema=true;}
      } else console.error("WhatsApp agent queue unavailable");
    }).finally(()=>{running=null;});
    return running;
  }
  return {enabled,kick,process,start(){if(enabled&&!stopped&&!timer){timer=setInterval(kick,5000);timer.unref();kick();}},
    async stop(){stopped=true;clearInterval(timer);await running;}};
}
