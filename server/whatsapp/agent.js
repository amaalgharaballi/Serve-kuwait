import { agentConfig } from "./agent-config.js";
import { createAgentStore } from "./agent-store.js";
import { createAnthropicClient } from "./anthropic-client.js";
import { MAX_AGENT_REPLIES, languageFor, preflight, validateDecision, mergeRequest,
  missingField, agentText, postingUrl, matchingReply, plainText } from "./agent-policy.js";

export function createWhatsAppAgent({pool,cloud,config=agentConfig(),store,anthropic,sender,kickSlack=()=>{}}) {
  const enabled=cloud.enabled && cloud.provider==="telnyx" && config.mode!=="off";
  store ||= createAgentStore(pool,{business:cloud.telnyxFrom,secret:cloud.ledgerSecret});
  anthropic ||= createAnthropicClient({config});
  let running=null,timer,stopped=false,reportedSchema=false;
  async function process(row) {
    if(!enabled || stopped)return;
    try {
      if (preflight(row.text,row.type)==="stop") {
        await store.stop(row);await store.finish(row,"skipped","stopped");return;
      }
      const state=await store.snapshot(row);
      if (state.reason) {await store.finish(row,"skipped",state.reason);return;}
      const lang=languageFor(row.text,state.chat?.language);
      const forced=preflight(row.text,row.type);
      if (state.count>=MAX_AGENT_REPLIES && !forced) {
        await store.finish(row,"skipped","daily_limit");return;
      }
      let decision,reason=forced;
      // Fixed safety decisions never depend on model cooperation. No images,
      // voice files or arbitrary tools are sent to Anthropic.
      if (forced) {
        decision={classification:state.chat?.classification || "other",language:lang,action:"handoff",faq:"unknown",
          summary:`Needs a human: ${forced}. ${plainText(row.text,350)}`,request:{}};
        // Extract volunteered employer requirements, including visa needs,
        // but keep the mandatory hand-off regardless of the model's action.
        if(forced==="sensitive_topic" && state.count<MAX_AGENT_REPLIES){
          try{
            const parsed=validateDecision(await anthropic.decide({text:plainText(row.text,4000,false),
              language:lang,history:state.history,previous:state.previous,chatKey:row.chat_key}),lang);
            decision={...parsed,action:"handoff",summary:decision.summary};
          }catch{ /* The safety hand-off is independent of model availability. */ }
        }
      } else {
        try {
          decision=validateDecision(await anthropic.decide({text:plainText(row.text,4000,false),language:lang,
            history:state.history,previous:state.previous,chatKey:row.chat_key}),lang);
          if (decision.action==="handoff" || (decision.action==="worker_help" && decision.faq==="unknown")) reason="unclear";
        } catch {
          reason="ai_unavailable";
          decision={classification:state.chat?.classification || "other",language:lang,action:"handoff",faq:"unknown",
            summary:`AI unavailable; human review needed. ${plainText(row.text,350)}`,request:{}};
        }
      }
      const request=mergeRequest(state.previous,decision.request);
      let reply;
      if (reason) reply=agentText(lang,"handoff");
      else if (decision.action==="decline") reply=agentText(lang,"decline");
      else if (decision.classification==="employer" && decision.action==="intake") {
        const missing=missingField(request);
        reply=missing ? agentText(lang,missing) : matchingReply(request,await store.workers(request),lang);
      } else if (decision.classification==="worker" && decision.action==="worker_help") {
        reply=agentText(lang,decision.faq)+"\n"+postingUrl(lang);
      } else {reason="unclear";reply=agentText(lang,"handoff");}
      const deliveryMode=config.mode==="live" && !cloud.sendEnabled ? "shadow" : config.mode;
      const draft=await store.reserve(row,{reply,decision,request,mode:deliveryMode,handoffReason:reason || null});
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
