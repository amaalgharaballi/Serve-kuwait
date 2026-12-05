import { readFileSync } from "node:fs";
import { AREAS, CATEGORIES } from "../../public/config.js";
import { faqTopics, requestFields, handoffReasons } from "./agent-policy.js";

const nullableString={type:["string","null"]};
const requestProperties=Object.fromEntries(requestFields.map(key=>[key,
  ["salary_min","salary_max"].includes(key)?{type:["integer","null"]}:nullableString]));
const schema={type:"object",additionalProperties:false,required:["classification","language","action","faq","summary","request","handoff_reason"],
  properties:{classification:{type:"string",enum:["employer","worker","other"]},language:{type:"string",enum:["en","ar"]},
    action:{type:"string",enum:["intake","worker_help","decline","handoff","clarify"]},faq:{type:"string",enum:faqTopics},
    handoff_reason:{type:"string",enum:handoffReasons},
    summary:{type:"string"},request:{type:"object",additionalProperties:false,required:requestFields,properties:requestProperties}}};

export function createAnthropicClient({config,fetchImpl=globalThis.fetch}) {
  return {
    async decide({text,language,history=[],previous={},chatKey}) {
      if (!config.apiKey) throw Error("anthropic_not_configured");
      const prompt=readFileSync(new URL("./agent-prompt.txt",import.meta.url),"utf8");
      let response;
      try {
        response=await fetchImpl("https://api.anthropic.com/v1/messages",{
          method:"POST",redirect:"error",signal:AbortSignal.timeout(20000),
          headers:{"x-api-key":config.apiKey,"anthropic-version":"2026-10-21","content-type":"application/json"},
          body:JSON.stringify({model:config.model,max_tokens:1000,
            system:prompt+"\nApproved categories: "+JSON.stringify(CATEGORIES.map(c=>({key:c.key,titles:c.titles})))+
              "\nApproved areas: "+JSON.stringify(AREAS),
            metadata:{user_id:chatKey},output_config:{format:{type:"json_schema",schema}},
            messages:[{role:"user",content:JSON.stringify({language,previous_intake:previous,history,
              current_inbound:text.slice(0,4000)})}]})
        });
      } catch { throw Error("anthropic_unavailable"); }
      if (!response.ok) {
        try { await response.body?.cancel(); } catch {}
        throw Error("anthropic_unavailable");
      }
      let result;
      try { result=await response.json(); } catch { throw Error("anthropic_invalid_response"); }
      if (result.stop_reason!=="end_turn" || !Array.isArray(result.content)) throw Error("anthropic_invalid_response");
      const json=result.content.filter(c=>c.type==="text").map(c=>c.text).join("");
      if (json.length>20000) throw Error("anthropic_invalid_response");
      try { return JSON.parse(json); } catch { throw Error("anthropic_invalid_response"); }
    }
  };
}
