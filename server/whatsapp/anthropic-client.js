import { readFileSync } from "node:fs";
import { AREAS, CATEGORIES } from "../../public/config.js";
import { EXPERIENCE_BANDS, SPOKEN_LANGUAGES } from "../../public/worker-fields.js";
import { requestFields, handoffReasons } from "./agent-policy.js";

const nullableString={type:["string","null"]};
const requestProperties=Object.fromEntries(requestFields.map(key=>[key,
  ["salary_min","salary_max"].includes(key)?{type:["integer","null"]}:nullableString]));

export const agentTools=[
  {name:"search_workers",
    description:"Search the live worker listings. Call it as soon as you know the role; area narrows it. "+
      "Returns up to 3 candidates with their exact public listing links, or an honest empty result. "+
      "Call it again whenever the employer changes role, area or adds a requirement.",
    input_schema:{type:"object",additionalProperties:false,required:["role"],
      properties:{role:{type:"string",description:"Role they are hiring for, e.g. Barista"},
        area:{...nullableString,description:"Kuwait area from the approved list, or null"},
        category:{...nullableString,description:"Approved category key if known, or null"}}}},
  {name:"save_request",
    description:"Save or update this employer's hiring request with whatever details are known so far. "+
      "Only pass facts the employer stated or confirmed in this conversation; omit or null unknown fields. "+
      "Call it as details accumulate, and always when there is no current match so the team can source candidates.",
    input_schema:{type:"object",additionalProperties:false,required:[],properties:{...requestProperties,
      requirements:{...nullableString,description:"The employer's specific needs in plain words (skills like baking, experience, languages, schedule), so the team sources for exactly that"}}}},
  {name:"create_worker_ad",
    description:"Create a free 30-day worker ad for the person in this chat, published under their own WhatsApp number (they can edit or remove it by signing in on the site with that number). "+
      "Two steps, always: first call it with confirmed=false once you have at least their name, the job and whether they are in Kuwait now — it validates and returns a preview without publishing. "+
      "Show that preview in chat and ask for a clear yes. Only when their NEXT message clearly agrees, call it again with the same details and confirmed=true. "+
      "Never set confirmed=true in the same turn as the first preview, and never publish details the worker didn't state.",
    input_schema:{type:"object",additionalProperties:false,required:["poster_name","category","job_title","in_kuwait","confirmed"],
      properties:{
        poster_name:{type:"string",description:"The worker's name as they gave it (2-60 chars)"},
        category:{type:"string",description:"Approved category key, or \"other\" for a job not in the catalog"},
        job_title:{type:"string",description:"Exact approved title for that category; for category \"other\", a short custom title (2-40 chars)"},
        title_en:{...nullableString,description:"English version of a custom title, when category is \"other\""},
        title_ar:{...nullableString,description:"Arabic version of a custom title, when category is \"other\""},
        area:{...nullableString,description:"Kuwait area from the approved list, or null if they didn't say or work anywhere"},
        asking_salary:{type:["integer","null"],description:"Asking salary in KD/month, or null"},
        experience_band:{type:["string","null"],enum:[...EXPERIENCE_BANDS,null],description:"Years of experience band, or null"},
        languages_spoken:{type:"array",items:{type:"string",enum:SPOKEN_LANGUAGES.map(option=>option.code)},description:"Languages they speak, approved codes only"},
        can_transfer:{type:["string","null"],enum:["ready","needs_release","unknown",null],description:"Visa transferability ONLY if they volunteered it; otherwise unknown"},
        description:{...nullableString,description:"Short first-person pitch built only from what they told you (skills, past work), max 800 chars, no contact details, no fees"},
        age:{type:["integer","null"],description:"Age only if they volunteered it (18-75), else null"},
        in_kuwait:{type:"boolean",description:"True only if they confirmed in this conversation that they are currently in Kuwait"},
        confirmed:{type:"boolean",description:"false = validate and preview only. true = publish, allowed only after they clearly agreed to the preview in a later message"}}}},
  {name:"get_request",
    description:"Fetch what this employer told us in earlier conversations (their last saved hiring request), so you don't re-ask.",
    input_schema:{type:"object",additionalProperties:false,required:[],properties:{}}},
  {name:"handoff",
    description:"Notify the human team that this chat needs them (payment/pricing, contracts, visa/legal, complaints, "+
      "human requested, sensitive, or two messages you could not understand). After calling it, close with one short polite line.",
    input_schema:{type:"object",additionalProperties:false,required:["reason","summary"],
      properties:{reason:{type:"string",enum:handoffReasons.filter(r=>r!=="unclear").concat("unclear")},
        summary:{type:"string",description:"One or two factual sentences for the team"}}}}
];

function apiMessages(history,text){
  const turns=[];
  for(const entry of history){
    const content=String(entry.content || "").trim();
    if(!content)continue;
    const role=entry.role==="assistant"?"assistant":"user";
    if(turns.length && turns[turns.length-1].role===role)
      turns[turns.length-1].content+="\n"+content;
    else turns.push({role,content});
  }
  if(!turns.length || turns[0].role!=="user")turns.unshift({role:"user",content:"[chat opened]"});
  if(turns[turns.length-1].role==="user")turns[turns.length-1].content+="\n"+text;
  else turns.push({role:"user",content:text});
  return turns.map(turn=>({role:turn.role,content:turn.content.slice(0,4000)}));
}

export function createAnthropicClient({config,fetchImpl=globalThis.fetch}) {
  async function call({system,messages,chatKey}) {
    if (!config.apiKey) throw Error("anthropic_not_configured");
    let response;
    try {
      response=await fetchImpl("https://api.anthropic.com/v1/messages",{
        method:"POST",redirect:"error",signal:AbortSignal.timeout(20000),
        headers:{"x-api-key":config.apiKey,"anthropic-version":"2026-10-21","content-type":"application/json"},
        body:JSON.stringify({model:config.model,max_tokens:700,system,tools:agentTools,
          metadata:{user_id:chatKey},messages})
      });
    } catch { throw Error("anthropic_unavailable"); }
    if (!response.ok) {
      try { await response.body?.cancel(); } catch {}
      throw Error("anthropic_unavailable");
    }
    let result;
    try { result=await response.json(); } catch { throw Error("anthropic_invalid_response"); }
    if (!Array.isArray(result.content) || !["end_turn","tool_use","max_tokens"].includes(result.stop_reason))
      throw Error("anthropic_invalid_response");
    return result;
  }
  return {
    // Conversational recruiter loop. `execute(name,input)` runs one tool and
    // returns a JSON-safe result; `take()` reserves one budgeted API call.
    async converse({language,history=[],text,chatKey,execute,take}) {
      const prompt=readFileSync(new URL("./agent-prompt.txt",import.meta.url),"utf8");
      const system=prompt+
        "\nConversation language chosen by the sender: "+(language==="ar"?"Arabic":"English")+
        "\nApproved categories: "+JSON.stringify(CATEGORIES.map(c=>({key:c.key,titles:c.titles})))+
        "\nApproved areas: "+JSON.stringify(AREAS);
      const messages=apiMessages(history,text);
      for (let turn=0;turn<5;turn++) {
        if (!(await take())) throw Error("agent_budget_exhausted");
        const result=await call({system,messages,chatKey});
        const content=result.content.filter(block=>block.type==="text" || block.type==="tool_use");
        const uses=content.filter(block=>block.type==="tool_use");
        if (result.stop_reason==="tool_use" && uses.length) {
          messages.push({role:"assistant",content});
          const results=[];
          for (const use of uses) {
            let output;
            try { output=await execute(use.name,use.input || {}); }
            catch { output={error:"tool_failed"}; }
            results.push({type:"tool_result",tool_use_id:use.id,
              content:JSON.stringify(output ?? {}).slice(0,8000)});
          }
          messages.push({role:"user",content:results});
          continue;
        }
        const reply=content.filter(block=>block.type==="text").map(block=>block.text).join("").trim();
        if (!reply || reply.length>6000) throw Error("anthropic_invalid_response");
        return reply;
      }
      throw Error("agent_loop_exhausted");
    }
  };
}
