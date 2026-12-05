import { agentConfig } from "./agent-config.js";
import { createAgentStore } from "./agent-store.js";
import { createAnthropicClient } from "./anthropic-client.js";
import { languagePlan, languageWelcome, languageChoice } from "./agent-onboarding.js";
import {selectWorkerMatches} from "./agent-matching.js";
import {confirmationAnswer,requestPlan,confirmationText} from "./agent-reuse.js";
import { MAX_AGENT_REPLIES, languageFor, preflight, validateDecision, mergeRequest,
  missingField, agentText, postingUrl, formatMatches, plainText, friendlyOpening, clarifyingReply } from "./agent-policy.js";

class DailyCapReached extends Error {}

export function createWhatsAppAgent({pool,cloud,config=agentConfig(),store,anthropic,sender,kickSlack=()=>{}}) {
  const enabled=cloud.enabled && cloud.provider==="telnyx" && config.mode!=="off";
  store ||= createAgentStore(pool,{business:cloud.telnyxFrom,secret:cloud.ledgerSecret});
  anthropic ||= createAnthropicClient({config});
  let running=null,timer,stopped=false,reportedSchema=false;
  async function decide(input) {
    if(config.apiKey) {
      const allowed=await store.takeAnthropicCall(config.dailyCap);
      kickSlack();
      if(!allowed)throw new DailyCapReached();
    }
    return anthropic.decide(input);
  }
  async function process(row) {
    if(!enabled || stopped)return;
    try {
      if (preflight(row.text,row.type)==="stop") {
        await store.stop(row);await store.finish(row,"skipped","stopped");return;
      }
      const state=await store.snapshot(row);
      if (state.reason) {await store.finish(row,"skipped",state.reason);return;}
      const plan=languagePlan(state,row.text);
      let lang=plan.language || languageFor(row.text,state.chat?.language);
      const forced=preflight(row.text,row.type);
      const safetyForced=forced && forced!=="unclear";
      if (state.count>=MAX_AGENT_REPLIES && !forced) {
        await store.finish(row,"skipped","daily_limit");return;
      }
      let quietForCap=!(await store.agentBudget(config.dailyCap));
      if(quietForCap){
        kickSlack();
        if(!forced || forced==="unclear"){
          await store.finish(row,"skipped","global_daily_cap");return;
        }
      }
      const text=plan.kind==="selected"?plan.text:row.text;
      const opening=!forced?friendlyOpening(text):null;
      const pendingConfirmation=state.previous.status==="confirming";
      const intakeContext=state.previous.role && missingField(state.previous) &&
        (state.chat?.classification==="employer" || state.previous.status==="collecting");
      const answer=!forced && pendingConfirmation?confirmationAnswer(text):null;
      let decision,reason=forced,replyOverride=null,onboarding;
      // Before a new chat's first welcome, classify non-greeting text only to
      // catch semantic safety topics. Normal intake waits for language choice.
      if(!safetyForced && plan.kind==="welcome"){
        if(!forced && !opening && !languageChoice(row.text)){
          try{
            decision=validateDecision(await decide({text:plainText(row.text,4000,false),language:lang,
              history:state.history,previous:state.previous,chatKey:row.chat_key}),lang);
            if(decision.handoff_reason!=="unclear")reason=decision.handoff_reason;
          }catch(error){
            if(error instanceof DailyCapReached){await store.finish(row,"skipped","global_daily_cap");return;}
            reason="ai_unavailable";
          }
        }
        if(!reason || reason==="unclear"){
          reason="";
          onboarding=plan.update;
          replyOverride=languageWelcome;
          decision={classification:state.chat?.classification || "other",language:lang,action:"clarify",faq:"unknown",
            summary:"New chat: ask for English or Arabic before continuing.",request:{}};
        }
      } else if(!forced && plan.kind==="selected"){
        onboarding=plan.update;
        if(!text){
          replyOverride=clarifyingReply(lang);
          decision={classification:state.chat?.classification || "other",language:lang,action:"clarify",faq:"unknown",
            summary:"Language selected; ask whether hiring or looking for work.",request:{}};
        }
      }
      // Fixed safety decisions never depend on model cooperation. No images,
      // voice files or arbitrary tools are sent to Anthropic.
      if(replyOverride!==null){
        // Deterministic onboarding consumes no extra model call.
      } else if(reason && !forced){
        decision={...(decision || {classification:state.chat?.classification || "other",language:lang,faq:"unknown",
          summary:`Human review needed before language onboarding. ${plainText(row.text,350)}`,request:{}}),
          action:"handoff"};
      } else if (forced) {
        decision={classification:state.chat?.classification || "other",language:lang,action:"handoff",faq:"unknown",
          summary:`Needs a human: ${forced}. ${plainText(row.text,350)}`,request:{}};
        // Extract volunteered employer requirements, including visa needs,
        // but keep the mandatory hand-off regardless of the model's action.
        if(forced==="sensitive_topic" && state.count<MAX_AGENT_REPLIES && !quietForCap){
          try{
            const parsed=validateDecision(await decide({text:plainText(row.text,4000,false),
              language:lang,history:state.history,previous:state.previous,chatKey:row.chat_key}),lang);
            decision={...parsed,action:"handoff",summary:decision.summary};
          }catch(error){
            if(error instanceof DailyCapReached)quietForCap=true;
            // Mandatory safety hand-off is independent of model availability.
          }
        }
      } else if((pendingConfirmation && (answer || (opening && !opening.name))) ||
        (intakeContext && opening && !opening.name)){
        decision={classification:"employer",language:lang,action:"intake",faq:"unknown",
          summary:"Continue the employer's pending detail confirmation.",request:{}};
      } else if(opening && !pendingConfirmation && !(intakeContext && opening.name)){
        reason="unclear";
        decision={classification:state.chat?.classification || "other",language:lang,action:"clarify",faq:"unknown",
          summary:"Greeting or introduction; ask whether hiring or looking for work.",request:{}};
      } else {
        try {
          decision=validateDecision(await decide({text:plainText(text,4000,false),language:lang,
            history:state.history,previous:state.previous,chatKey:row.chat_key}),lang);
          if(decision.handoff_reason!=="unclear" || decision.action==="handoff")reason=decision.handoff_reason;
          else if(decision.action==="clarify" || (decision.action==="worker_help" && decision.faq==="unknown"))reason="unclear";
        } catch(error) {
          if(error instanceof DailyCapReached){
            await store.finish(row,"skipped","global_daily_cap");return;
          }
          reason="ai_unavailable";
          decision={classification:state.chat?.classification || "other",language:lang,action:"handoff",faq:"unknown",
            summary:`AI unavailable; human review needed. ${plainText(text,350)}`,request:{}};
        }
      }
      let request=mergeRequest(state.previous,decision.request);
      let confirmationFields=state.previous.confirmation_fields || [],confirming=false;
      if(!reason && replyOverride===null && decision.classification==="employer" && decision.action==="intake"){
        const reuse=requestPlan(state.previous,decision.request,answer);
        request=reuse.request;confirmationFields=reuse.fields;
        if(reuse.fields.length){replyOverride=confirmationText(request,reuse.fields,lang);confirming=true;}
      }
      if(replyOverride===null && !reason && !["decline","intake","worker_help"].includes(decision.action))reason="unclear";
      const unclearCount=replyOverride!==null?0:reason==="unclear"?(state.chat?.unclear_count || 0)+1:0;
      let matchStatus=confirming?"confirming":pendingConfirmation && replyOverride===null && !reason?"collecting":state.previous.status || "collecting",matching=null,sourcing=false;
      let reply;
      if(replyOverride!==null)reply=replyOverride;
      else if(reason==="unclear" && unclearCount<2){
        reason="";
        reply=clarifyingReply(lang,opening);
      } else if (reason) reply=agentText(lang,"handoff");
      else if (decision.action==="decline") reply=agentText(lang,"decline");
      else if (decision.classification==="employer" && decision.action==="intake") {
        const missing=missingField(request);
        if(missing){reply=agentText(lang,missing);matchStatus="collecting";}
        else{
          const matches=selectWorkerMatches(request,await store.workers(request));
          reply=formatMatches(request,matches,lang);
          matchStatus=matches.tier==="none"?"open":matches.tier==="out_of_scope"?"out_of_scope":"matched";
          matching={tier:matches.tier,worker_ids:matches.workers.map(w=>w.id)};
          if(matchStatus==="open"){
            sourcing=true;
            const salary=request.salary_range_text || `${request.salary_min ?? "?"}–${request.salary_max ?? request.salary_min ?? "?"} KD/month`;
            decision.summary=`Open hiring request: ${plainText(request.role,80)} · ${plainText(request.area,60)} · Salary: ${plainText(salary,80,false)} · Start: ${plainText(request.start_date,80)} · Business: ${plainText(request.company_name,120)}`;
          }
        }
      } else if (decision.classification==="worker" && decision.action==="worker_help") {
        reply=agentText(lang,decision.faq)+"\n"+postingUrl(lang);
      } else {reason="unclear";reply=agentText(lang,"handoff");}
      if(quietForCap)reply=null;
      const deliveryMode=config.mode==="live" && !cloud.sendEnabled ? "shadow" : config.mode;
      const draft=await store.reserve(row,{reply,decision,request,mode:deliveryMode,handoffReason:reason || null,unclearCount,onboarding,matchStatus,matching,sourcing,confirmationFields});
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
