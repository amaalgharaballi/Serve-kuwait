import { CATEGORIES, AREAS, FEE_PATTERN, OUT_OF_SCOPE } from "./config.js?v=custom-title-1";
import { STRINGS } from "./i18n.js?v=hiring-audit-1";
import { CUSTOM_JOB_TITLE } from "./job-titles.js?v=custom-title-1";
import { categoryIcon, bilingualHeadingContent } from "./brand.js?v=retired-samples-1";
import { showInlineError } from "./presentation.js?v=calm-design-1";
import { formatInternationalPhone, isValidInternationalPhone } from "./phone.js?v=launch-2";
import { bilingualIssue } from "./bilingual-text.js?v=manual-bilingual-2";

const COPY = {
  en: { postingAs: "Posting as:", edit: "Edit business details", location: "Job location", optional: "(optional)", required: "Required · مطلوب", detailsHint: "Required · 10–800 characters", pickCategory: "Choose the type of work first.", other: "Something else…" },
  ar: { postingAs: "تنشر باسم:", edit: "تعديل بيانات النشاط", location: "موقع العمل", optional: "(اختياري)", required: "مطلوب · Required", detailsHint: "مطلوب · من 10 إلى 800 حرف", pickCategory: "اختر نوع العمل أولاً.", other: "شيء آخر…" }
};
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));

// Only employer validation changes here; worker step validation remains separate.
export function hiringProblems(ad, form) {
  const issues=[], add=(condition,field,key)=>{if(!condition)issues.push({field,key});};
  add(CATEGORIES.some(category=>category.key===ad.category),"category","eCategory");
  if(ad.job_title_custom || ad.category==="other"){
    add(typeof ad.job_title==="string"&&ad.job_title.length>=2&&ad.job_title.length<=40,"job_other","eJobOther");
    add(!OUT_OF_SCOPE.test(ad.job_title||""),"job_other","eScope");
    add(!/\d{4,}/.test(ad.job_title||""),"job_other","eId");
  } else add(Boolean(CATEGORIES.find(category=>category.key===ad.category)?.titles?.includes(ad.job_title)),"job_title","eJobTitle");
  for(const field of ["title_en","title_ar","note_en","note_ar"]){
    if(!ad[field])continue;
    const problem=bilingualIssue({...ad,title_en:null,title_ar:null,note_en:null,note_ar:null,[field]:ad[field]},{
      custom:ad.job_title_custom,feePattern:FEE_PATTERN,scopePattern:OUT_OF_SCOPE
    });
    if(problem)issues.push({field:problem.field,key:problem.error});
  }
  const raw=form.elements.salary_h.value;
  add(!form.elements.salary_h.validity.badInput&&(raw===""||(Number.isInteger(Number(raw))&&Number(raw)>=0&&Number(raw)<=5000)),"salary","eSalary");
  add(AREAS.includes(ad.area),"area","eArea");
  add(ad.description.length>=10&&ad.description.length<=800,"description","eDetails");
  add(!FEE_PATTERN.test(ad.description),"description","eFees");
  add(!/\d{12}/.test(ad.description),"description","eId");
  add(form.elements.isBusiness.checked,"is_business","eBusinessCheck");
  add(form.elements.noFees.checked,"no_fees","eNoFeesCheck");
  add(isValidInternationalPhone(ad.whatsapp),"whatsapp","ePhone");
  return issues;
}

export function createHiringForm({form,getLanguage,getBusiness,getCustom,bilingualEditor,onChange,onEditBusiness}){
  const $=id=>document.getElementById(id);
  const choices=(items,attribute,selected)=>items.map(({value,label,icon})=>
    `<button type="button" class="hiring-choice" ${attribute}="${escape(value)}" aria-pressed="${value===selected}">${icon||""}<span>${escape(label)}</span></button>`).join("");
  for(const [id,attribute,name] of [["hiringCategoryChoices","data-hiring-category","category"],["hiringJobChoices","data-hiring-job","job_title"]]){
    $(id).addEventListener("click",event=>{
      const button=event.target.closest(`[${attribute}]`);if(!button||button.disabled)return;
      const value=button.getAttribute(attribute);if(form.elements[name].value===value)return;
      form.elements[name].value=value;
      form.elements[name].dispatchEvent(new Event("change",{bubbles:true}));onChange();
    });
  }
  $("hiringBusinessSummary").addEventListener("click",event=>{
    if(!event.target.closest(".hiring-summary-edit"))return;
    event.preventDefault();onEditBusiness();
  });
  function render(active){
    form.classList.toggle("hiring-flow-active",active);
    form.elements.category.hidden=active;form.elements.job_title.hidden=active;
    form.elements.isBusiness.required=active;form.elements.noFees.required=active;
    $("hiringCategoryChoices").hidden=!active;$("hiringJobChoices").hidden=!active;
    if(!active)return;
    const lang=getLanguage(),copy=COPY[lang]||COPY.en,strings=STRINGS[lang]||STRINGS.en,business=getBusiness();
    $("legacyWorkerSection").hidden=true;
    const custom=getCustom();
    $("jobSelRow").hidden=form.elements.category.value==="other";
    $("jobOtherRow").hidden=!custom;
    form.elements.job_other.required=custom;
    $("hiringJobChoices").hidden=form.elements.category.value==="other";
    const categories=CATEGORIES.map(category=>({value:category.key,label:strings.cats[category.key],icon:categoryIcon(category.key)}));
    $("hiringCategoryChoices").innerHTML=choices(categories,"data-hiring-category",form.elements.category.value);
    const titles=CATEGORIES.find(category=>category.key===form.elements.category.value)?.titles;
    $("hiringJobChoices").innerHTML=titles
      ? choices([...titles.map(value=>({value,label:strings.jobs[value]||value})),{value:CUSTOM_JOB_TITLE,label:copy.other}],"data-hiring-job",form.elements.job_title.value)
      : `<p class="small">${escape(copy.pickCategory)}</p>`;
    for(const id of ["hiringCategoryLabel","hiringJobLabel"]){
      const node=$(id),key=id==="hiringCategoryLabel"?"fCategory":"fJob";
      node.innerHTML=`${escape(strings[key])} <small class="hiring-requirement">${escape(copy.required)}</small>`;
    }
    $("hiringCustomTitleLabel").innerHTML=`${escape(strings.fJobOther)} <small class="hiring-requirement">${escape(copy.required)}</small>`;
    $("lDetails").innerHTML=`${escape(strings.fDetailsH)} <small class="hiring-requirement">${escape(copy.required)}</small>`;
    $("hDetails").textContent=copy.detailsHint;
    $("lArea").textContent=`${copy.location} ${copy.optional}`;
    $("areaField").hidden=false;form.elements.area.required=false;
    form.elements.salary_h.closest("label").querySelector('[data-i18n="fSalaryH"]').textContent=`${strings.fSalaryH} ${copy.optional}`;
    $("hiringProvidedLegend").innerHTML=bilingualHeadingContent("Provided","المزايا المتوفرة");
    for(const [name,key] of [["isBusiness","cBusiness"],["noFees","cNoFees"]]){
      const input=form.elements[name];input.required=true;
      const copyNode=input.closest("label").querySelector("[data-i18n]");
      copyNode.classList.add("hiring-check-copy");
      const languages=lang==="ar"?["ar","en"]:["en","ar"];
      copyNode.innerHTML=languages.map((language,index)=>`<span lang="${language}" dir="${language==="ar"?"rtl":"ltr"}"${index?' class="hiring-copy-secondary"':""}>${escape(STRINGS[language][key])}</span>`).join("");
    }
    if(business){
      $("hiringBusinessSummary").innerHTML=`<p class="posting-business-line"><span>${escape(copy.postingAs)}</span> <strong dir="auto">${escape(business.name)}</strong><span aria-hidden="true"> · </span><span>${escape(strings.areas[business.area]||business.area)}</span><span aria-hidden="true"> · </span><span class="summary-phone">${lang==="ar"?"واتساب":"WhatsApp"} <bdi dir="ltr">${escape(formatInternationalPhone(business.whatsapp))}</bdi></span></p><a class="hiring-summary-edit" href="/?account=1&amp;lang=${lang}">${escape(copy.edit)}</a>`;
    }
  }
  function showIssues(issues,{focus=true}={}){
    const language=getLanguage(),seen=new Set();let first;
    for(const {field,key,error,vars} of issues){
      const aliases={category:"hiringCategoryChoices",job_title:"hiringJobChoices"};
      let target=aliases[field]?$(aliases[field]):null;
      if(/^(title|note)_(en|ar)$/.test(field))target=bilingualEditor.target(field,false);
      if(!target){
        const name=({job_other:"job_other",description:"description",salary:"salary_h",is_business:"isBusiness",no_fees:"noFees",area:"area"})[field];
        target=name?form.elements[name]:$("hiringBusinessSummary");
      }
      if(!target||seen.has(target))continue;seen.add(target);
      let message=STRINGS[language]?.[key||error]||STRINGS.en[key||error]||STRINGS[language]?.eGeneric||STRINGS.en.eGeneric;
      message=message.replace(/\{(\w+)\}/g,(match,name)=>vars?.[name]??match);
      target.setAttribute("aria-invalid","true");
      (target.closest("label")||target).classList.add("field-invalid");
      showInlineError(target,message);
      if(target.type==="checkbox"){
        const label=target.closest("label"),inline=label.querySelector(".field-error:last-child");
        if(inline)label.after(inline);
      }
      if(!first || (first.compareDocumentPosition(target)&Node.DOCUMENT_POSITION_PRECEDING))first=target;
    }
    if(focus&&first){
      const focusTarget=first.matches("input,select,textarea,button")?first:first.querySelector("button:not(:disabled)")||first;
      if(!focusTarget.matches("input,select,textarea,button"))focusTarget.tabIndex=-1;
      focusTarget.focus({preventScroll:true});first.scrollIntoView({block:"center",behavior:"smooth"});
    }
  }
  return {render,showIssues};
}
