import { createHmac } from "node:crypto";
import { AREAS, CATEGORIES, OUT_OF_SCOPE } from "../../public/config.js";
import { localizedAdTitle, localizedAdArea } from "../../public/ad-labels.js";

export const MAX_AGENT_REPLIES = 10;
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
  matched:"Here are some live worker ads matching your hiring request. Sign in as a business on the site to contact them.",
  noMatches:"I saved your hiring request, but couldn't find a close live worker match yet.",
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
  matched:"هذه إعلانات عمال متاحة تناسب طلب التوظيف. سجّل الدخول كصاحب عمل وأكمل ملف نشاطك للتواصل معهم.",
  noMatches:"حفظت طلب التوظيف، لكن لم أجد حالياً إعلان عامل متاحاً يناسبه بشكل قريب.",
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
  if (OUT_OF_SCOPE.test(request.role || "")) return agentText(lang,"decline");
  const role=(request.role || "").toLowerCase(),tokens=role.split(/\s+/).filter(v=>v.length>=3);
  const scored=workers.filter(w=>!w.hidden && new Date(w.expires_at)>now && w.kind==="seeking")
    .map(w=>{
      const titles=[w.job_title,w.title_en,w.title_ar].filter(Boolean).join(" ").toLowerCase();
      const roleScore=titles.includes(role)?8:tokens.some(token=>titles.includes(token))?4:0;
      return {w,score:roleScore+(w.category===request.category?3:0)+(w.area===request.area?2:0)};
    }).filter(x=>x.score>=3).sort((a,b)=>b.score-a.score).slice(0,3);
  if (!scored.length) return agentText(lang,"noMatches");
  const lines=scored.map(({w})=>{
    if (!/^[a-f0-9-]{36}$/i.test(w.id)) throw Error("invalid_worker_link");
    return `${plainText(localizedAdTitle(w,lang),80)} · ${plainText(localizedAdArea(w.area,lang),60)} — https://servekuwait.com/a/${w.id}?lang=${lang}`;
  });
  return agentText(lang,"matched")+"\n"+lines.join("\n");
}
