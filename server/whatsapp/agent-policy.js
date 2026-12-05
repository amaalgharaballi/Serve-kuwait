import { createHmac } from "node:crypto";
import { AREAS, CATEGORIES, OUT_OF_SCOPE } from "../../public/config.js";
import { localizedAdTitle, localizedAdArea } from "../../public/ad-labels.js";
import {selectWorkerMatches,requestRoleLabel} from "./agent-matching.js";

const chatCapEnv = Number.parseInt(process.env.WHATSAPP_AGENT_CHAT_CAP || "", 10);
export const MAX_AGENT_REPLIES = Number.isInteger(chatCapEnv) && chatCapEnv >= 1 && chatCapEnv <= 500 ? chatCapEnv : 15;
export const HOURS = 3600000;
export const requestFields = ["role","category","area","salary_min","salary_max","salary_range_text","start_date","nationality_visa_needs","company_name"];
export const faqTopics = ["post","how","manage","contact","privacy","duration","scope","unknown"];
export const handoffReasons = ["unclear","human_requested","angry","sensitive_topic","complaint","payment","pricing","contract","visa"];
export function friendlyOpening(text) {
  const value=String(text || "").trim().replace(/[!؟?.،,]+$/u,"").trim();
  if (/^(?:hi|hey|hello|test|testing|salam|salaam|السلام عليكم|وعليكم السلام|مرحبا|مرحباً|هلا|أهلا|اهلا|اختبار|تجربة|صباح الخير|مساء الخير)$/iu.test(value)) return {name:""};
  if (/\b(?:hiring|hire|work|worker|job|barista|cook|waiter|cleaner|need|looking)\b|موظف|عامل|عمل|وظيف|توظيف|باريستا|طباخ/iu.test(value)) return null;
  if (CATEGORIES.some(category=>(category.titles || []).some(title=>title.toLowerCase()===value.toLowerCase()))) return null;
  const intro=/^(?:my name is|i am|i'm|اسمي|أنا|انا|hi|hello|مرحبا|هلا)\s+(.+)$/iu.exec(value);
  const name=intro?.[1] || value;
  if ((intro || /^[A-Z]|\p{Script=Arabic}/u.test(name)) &&
      /^[\p{L}'’-]{2,25}(?: [\p{L}'’-]{2,25})?$/u.test(name)) return {name};
  return null;
}
export function clarifyingReply(lang,opening) {
  const name=opening?.name ? plainText(opening.name,45) : "";
  return lang==="ar"
    ? `أهلاً${name?" "+name:""}! هل تبحث عن موظف، أم تبحث عن عمل؟`
    : `Hi${name?" "+name:""}! Are you hiring someone, or looking for work?`;
}
export const agentChatKey = (business,phone,secret) => createHmac("sha256",secret).update(JSON.stringify(["serve-kuwait-agent",business,phone])).digest("hex");
export const postingUrl = lang => `https://servekuwait.com/?post=seeking&lang=${lang === "ar" ? "ar" : "en"}`;
export function languageFor(text, previous = "en") {
  if (/\p{Script=Arabic}/u.test(text || "")) return "ar";
  if (/[a-z]{3}/i.test(text || "")) return "en";
  return previous === "ar" ? "ar" : "en";
}
export function dayStart(now) {
  const adjusted=new Date(+now+3*HOURS);
  return new Date(Date.UTC(adjusted.getUTCFullYear(),adjusted.getUTCMonth(),adjusted.getUTCDate())-3*HOURS);
}
export function plainText(value,limit=700,redactNumbers=true) {
  let text=String(value || "").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g," ")
    .replace(/https?:\/\/\S+/gi,"").replace(/[*_`#<>]/g,"")
    .replace(/[٠-٩]/g,c=>String("٠١٢٣٤٥٦٧٨٩".indexOf(c)))
    .replace(/[۰-۹]/g,c=>String("۰۱۲۳۴۵۶۷۸۹".indexOf(c)));
  if(redactNumbers)text=text.replace(/\+?\d(?:[\d ().-]{5,})\d/g,"[number omitted]");
  return Array.from(text.trim()).slice(0,limit).join("");
}
export function preflight(text,type) {
  if (type !== "text" || !text?.trim()) return "non_text";
  if (/^(?:STOP|UNSUBSCRIBE|إيقاف|ايقاف|توقف|وقف)$/iu.test(text.trim())) return "stop";
  if (/(?:\bhuman\b|speak to|talk to (?:someone|a person)|(?:want|need|talk|speak|contact|get|ask|call)(?:\s+\w+){0,3}\s+(?:ahmad|ahmed)\b|(?:كلم|أكلم|اكلم|أريد|اريد|ابي|أبي|تحدث|التحدث|تواصل)(?:\s+(?:مع|إلى|الى))?\s+(?:أحمد|احمد)|شخص حقيقي|بشري|موظف الدعم)/iu.test(text)) return "human_requested";
  if (/(?:\bangry\b|scam|fraud|complain|upset|bullshit|fuck|غاضب|زعلان|نصاب|احتيال|شكوى|شكوى)/iu.test(text)) return "angry";
  if (/(?:\bpay(?:ment)?\b|\bpric(?:e|ing)\b|\bfees?\b|\bcost\b|\bcontract\b|\bvisa\b|residen|iqama|transfer|رسوم|دفع|سعر|أسعار|اسعار|عقد|تأشيرة|فيزا|إقامة|اقامة|تحويل|تنازل|كفيل)/iu.test(text)) return "sensitive_topic";
  if (text.length>4000) return "unclear";
  return "";
}
export function validateDecision(value,lang) {
  if (!value || !["employer","worker","other"].includes(value.classification) ||
      value.language!==lang || !["intake","worker_help","decline","handoff","clarify"].includes(value.action) ||
      !faqTopics.includes(value.faq) || typeof value.summary!=="string" || value.summary.length>1500 ||
      !value.request || typeof value.request!=="object" || Array.isArray(value.request)) throw Error("invalid_agent_decision");
  const result={};
  for (const field of requestFields) {
    const v=value.request[field];
    if (v==null) { result[field]=null;continue; }
    if (field.startsWith("salary_") && field!=="salary_range_text") {
      if (!Number.isInteger(v) || v<0 || v>10000) throw Error("invalid_agent_decision");
      result[field]=v;
    } else {
      const max=field==="role"?80:field==="company_name"?120:500;
      if (typeof v!=="string" || !v.trim() || v.length>max) throw Error("invalid_agent_decision");
      result[field]=field==="category" || field==="area" ? v : plainText(v,max,false);
    }
  }
  if (result.category && !CATEGORIES.some(c=>c.key===result.category)) throw Error("invalid_agent_decision");
  if (result.area && !AREAS.includes(result.area)) throw Error("invalid_agent_decision");
  if (result.salary_min!=null && result.salary_max!=null && result.salary_min>result.salary_max) throw Error("invalid_agent_decision");
  if (value.action==="intake" && value.classification!=="employer") throw Error("invalid_agent_decision");
  if (value.action==="worker_help" && value.classification!=="worker") throw Error("invalid_agent_decision");
  const handoffReason=value.handoff_reason ?? "unclear";
  if(!handoffReasons.includes(handoffReason)) throw Error("invalid_agent_decision");
  return {...value,handoff_reason:handoffReason,summary:plainText(value.summary,500),request:result};
}
// Tolerant field cleaner for model-supplied save_request input: invalid or
// out-of-range values become null instead of failing the conversation.
export function cleanRequestFields(value={}) {
  const result={};
  for (const field of requestFields) {
    const v=value?.[field];
    if (v==null) { result[field]=null; continue; }
    if (field.startsWith("salary_") && field!=="salary_range_text") {
      result[field]=Number.isInteger(v) && v>=0 && v<=10000 ? v : null;
    } else if (typeof v!=="string" || !v.trim()) result[field]=null;
    else if (field==="category") result[field]=CATEGORIES.some(c=>c.key===v)?v:null;
    else if (field==="area") result[field]=AREAS.includes(v)?v:null;
    else result[field]=plainText(v,field==="role"?80:field==="company_name"?120:500,false) || null;
  }
  if (result.salary_min!=null && result.salary_max!=null && result.salary_min>result.salary_max)
    result.salary_max=null;
  return result;
}
// Outbound safety net for model-written replies: only servekuwait.com links,
// no phone-number-length digit runs outside links, bounded length.
export function scrubReply(text) {
  const value=String(text || "").replace(/[\u0000-\u0008\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g," ");
  const scrubbed=value.split(/(https?:\/\/\S+)/gi).map((part,index)=>{
    if (index%2) return /^https:\/\/servekuwait\.com\//i.test(part) ? part : "[link removed]";
    return part.replace(/\+?[\d٠-٩۰-۹][\d٠-٩۰-۹\s().-]{5,}[\d٠-٩۰-۹]/g,run=>
      /^(?:\d{4}[\/.-]\d{1,2}[\/.-]\d{1,2}|\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})$/.test(run.trim()) ? run :
      (run.match(/[\d٠-٩۰-۹]/g) || []).length>=7 ? "[number removed]" : run);
  }).join("");
  const bounded=Array.from(scrubbed.trim()).slice(0,1200).join("").trim();
  return bounded || null;
}
export function mergeRequest(previous={}, current={}) {
  return Object.fromEntries(requestFields.map(key=>[key,current[key]??previous[key]??null]));
}
export function missingField(request) {
  return ["role","area","salary_range_text","start_date","company_name"].find(key =>
    key==="salary_range_text" ? !request[key] && request.salary_min==null : !request[key]);
}
const english={
  handoff:"I'll pass this to Ahmad. Someone will reply soon.",
  decline:"I can only help with Serve Kuwait ads and service-worker hiring in Kuwait.",
  role:"What role are you hiring for?",
  area:"Which Kuwait area is the job in?",
  salary_range_text:"What monthly salary or salary range are you offering in KD? You can say negotiable.",
  start_date:"When would you like the person to start?",
  company_name:"What is your company or business name? You can also mention any other hiring requirements (optional).",
  matched:"Sign in as a business on servekuwait.com to contact them.",
  noMatches:"We don't have a suitable worker match yet. I've saved your request as open and asked Ahmad to source candidates. We'll message you when a match joins.",
  post:"Looking for work? Post your free ad here:",
  how:"Serve Kuwait connects service workers already in Kuwait with businesses. Posting is free. You can post your ad here:",
  manage:"You can edit, renew or remove your ad through your account on the site. To post a free ad:",
  contact:"Businesses sign in and complete their business profile to contact workers. Job-opening contacts are public. You can post a free worker ad here:",
  privacy:"Worker phone numbers are only shown to signed-in employers with a business profile. You can post a free ad here:",
  duration:"Ads run for 30 days and owners can renew them. Posting is free:",
  scope:"We cover service work in Kuwait: cafés, kitchens, shops, commercial cleaning, salons and pet grooming. Post a free ad here:"
};
const arabic={
  handoff:"سأحوّل المحادثة إلى أحمد. سيتواصل معك أحد أفراد الفريق قريباً.",
  decline:"أستطيع المساعدة فقط بخصوص إعلانات Serve Kuwait وتوظيف عمال الخدمات في الكويت.",
  role:"ما الوظيفة التي تبحث عن موظف لها؟",
  area:"في أي منطقة بالكويت تقع الوظيفة؟",
  salary_range_text:"كم الراتب الشهري أو نطاق الراتب بالدينار الكويتي؟ يمكنك قول قابل للتفاوض.",
  start_date:"متى تريد أن يبدأ الموظف العمل؟",
  company_name:"ما اسم شركتك أو نشاطك التجاري؟ يمكنك أيضاً ذكر أي متطلبات توظيف إضافية (اختياري).",
  matched:"سجّل الدخول كصاحب عمل على servekuwait.com للتواصل معهم.",
  noMatches:"ما عندنا حالياً عامل مناسب لطلبك. حفظت طلبك مفتوحاً وبلغت أحمد للبحث عن مرشحين. بنتواصل معك إذا انضم عامل مناسب.",
  post:"تبحث عن عمل؟ انشر إعلانك مجاناً هنا:",
  how:"Serve Kuwait يربط عمال الخدمات الموجودين في الكويت بالأنشطة التجارية. النشر مجاني. انشر إعلانك هنا:",
  manage:"يمكنك تعديل إعلانك أو تجديده أو حذفه من حسابك على الموقع. لنشر إعلان مجاني:",
  contact:"يسجّل أصحاب العمل الدخول ويكملون ملف النشاط للتواصل مع العمال. بيانات التواصل في إعلانات الوظائف عامة. انشر إعلانك مجاناً هنا:",
  privacy:"تظهر أرقام العمال فقط لأصحاب العمل المسجلين الذين لديهم ملف نشاط تجاري. انشر إعلانك مجاناً هنا:",
  duration:"تستمر الإعلانات 30 يوماً ويمكن لأصحابها تجديدها. النشر مجاني:",
  scope:"نغطي أعمال الخدمات في الكويت: المقاهي والمطابخ والمحلات والتنظيف التجاري والصالونات والعناية بالحيوانات. انشر إعلانك مجاناً هنا:"
};
export const agentText = (lang,key) => (lang==="ar"?arabic:english)[key] || (lang==="ar"?arabic:english).handoff;
export function matchingReply(request,workers,lang,now=new Date()) {
  return formatMatches(request,selectWorkerMatches(request,workers,now),lang);
}
export function formatMatches(request,selection,lang) {
  if(selection.tier==="out_of_scope")return agentText(lang,"decline");
  if(!selection.workers.length)return agentText(lang,"noMatches");
  const ar=lang==="ar",role=plainText(requestRoleLabel(request,lang),80);
  const area=plainText(localizedAdArea(request.area,lang),60);
  const n=selection.workers.length;
  const nouns={Cook:["cook","cooks"],Barista:["barista","baristas"],Waiter:["waiter","waiters"],
    "Café attendant":["café attendant","café attendants"],"Assistant cook":["assistant cook","assistant cooks"],
    "Cleaner (commercial)":["commercial cleaner","commercial cleaners"],Barber:["barber","barbers"],
    "Nail technician":["nail technician","nail technicians"],"Kitchen helper":["kitchen helper","kitchen helpers"]};
  const noun=nouns[requestRoleLabel(request,"en")]?.[n===1?0:1];
  const intro=ar?`عندنا ${n===1?"مرشح":n+" مرشحين"} لوظيفة ${role}`:
    `${n===1?"Here's one":"Here are "+n} ${noun || (n===1?"candidate":"candidates")+" for "+role}`;
  const counts=new Map();
  for(const w of selection.workers){const key=w.area && w.area!=="Other"?w.area:null;counts.set(key,(counts.get(key)||0)+1);}
  const locations=[...counts].map(([place,count])=>{
    if(!place)return ar?`${count===1?"مرشح":"مرشحون"} بدون منطقة محددة`:`${["","one","two","three"][count]} with area not specified`;
    const location=plainText(localizedAdArea(place,lang),60);
    const elsewhere=request.area && request.area!=="Other" && place!==request.area?(ar?" (منطقة أخرى)":" (another area)"):"";
    return ar?`${count===1?"مرشح":count===2?"مرشحين":count+" مرشحين"} في ${location}${elsewhere}`:
      `${["","one","two","three"][count]} in ${location}${elsewhere}`;
  }).join(ar?"، ":", ");
  let heading=`${intro}: ${locations}.`;
  const onlyPlace=counts.size===1?[...counts.keys()][0]:null;
  if(onlyPlace){
    const location=plainText(localizedAdArea(onlyPlace,lang),60);
    const elsewhere=request.area && request.area!=="Other" && onlyPlace!==request.area?(ar?" (منطقة أخرى)":" (another area)"):"";
    heading=`${intro} ${ar?"في":"in"} ${location}${elsewhere}.`;
  }
  if(selection.tier==="related"){
    heading=ar?`ما عندنا تطابق تام لوظيفة ${role} حالياً. عندنا ${n} مرشحين في وظائف قريبة بنفس المجال، وليست مطابقة تماماً:`
      :`No exact ${role} match yet. Here ${n===1?"is":"are"} ${n} ${n===1?"candidate":"candidates"} in closely related roles in the same category, not exact matches:`;
  }else if(!selection.localCount && request.area && request.area!=="Other"){
    const unknown=selection.workers.some(w=>!w.area || w.area==="Other");
    heading=(ar?`لا يوجد ${role}${unknown?" مؤكد":""} في ${area} حالياً. `:
      `No ${unknown?"confirmed ":""}${role} in ${area} yet. `)+heading;
  }
  const lines=selection.workers.map(w=>{
    const label=selection.tier==="related"?(ar?"وظيفة قريبة: ":"Related: "):"";
    const known=w.area && w.area!=="Other";
    const elsewhere=known && request.area && request.area!=="Other" && w.area!==request.area?(ar?" (منطقة أخرى)":" (another area)"):"";
    const location=known?plainText(localizedAdArea(w.area,lang),60):(ar?"المنطقة غير محددة":"Area not specified");
    return `${label}${plainText(localizedAdTitle(w,lang),80)} · ${location}${elsewhere} — https://servekuwait.com/a/${w.id}?lang=${lang}`;
  });
  return heading+"\n"+lines.join("\n")+"\n"+agentText(lang,"matched");
}
