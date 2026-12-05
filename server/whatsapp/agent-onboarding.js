import {friendlyOpening} from "./agent-policy.js";

export const languageWelcome="Welcome to Serve Kuwait! Reply 1 for English / أرسل ٢ للعربية";

export function languageChoice(text) {
  const value=String(text || "").trim().toLowerCase().replace(/[\u064b-\u065f\u0670]/g,"");
  if(["1","١","۱","english","en"].includes(value))return "en";
  if(["2","٢","۲","arabic","عربي","العربية","عربى","ar"].includes(value))return "ar";
  return null;
}

export function languagePlan(state,text) {
  const saved=state.chat?.language_onboarding;
  if(saved?.chosen)return {kind:"none",language:state.chat.language};
  const choice=languageChoice(text);
  if(saved?.awaiting && choice){
    return {kind:"selected",language:choice,text:saved.pending || "",
      update:{chosen:true,awaiting:false,pending:null}};
  }
  if(saved?.awaiting || !state.hasAgentReply){
    const request=choice || friendlyOpening(text) ? "" : String(text || "").trim();
    const previous=String(saved?.pending || "");
    // Keep the first request. Additional details fit within the same bounded
    // prompt budget; language-picker replies themselves are never job facts.
    const pending=(previous ? previous+(request?"\n"+request:"") : request).slice(0,4000);
    return {kind:"welcome",update:{chosen:false,awaiting:true,pending:pending || null}};
  }
  return {kind:"none"};
}
