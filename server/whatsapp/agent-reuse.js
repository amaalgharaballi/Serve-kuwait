import {mergeRequest,plainText} from "./agent-policy.js";
import {sameRole,roleCategory,requestRoleLabel} from "./agent-matching.js";
import {localizedAdArea} from "../../public/ad-labels.js";

const groups={
  area:["area"],company:["company_name"],
  salary:["salary_min","salary_max","salary_range_text"],start:["start_date"]
};
const has=(request,group)=>groups[group].some(key=>request[key]!=null && request[key]!=="");
export function confirmationAnswer(text){
  const value=String(text || "").trim().replace(/[.!؟!،]+$/u,"").toLowerCase();
  if(/^(yes|yes please|yeah|yep|correct|same|same details|نعم|اي|إي|ايه|ايوه|أيوه|صحيح|تمام|نفس التفاصيل)$/.test(value))return "yes";
  if(/^(no|no thanks|nope|لا|كلا|مو نفس التفاصيل)$/.test(value))return "no";
  return null;
}
export function requestPlan(previous,current,answer){
  const request=mergeRequest(previous,current);
  // A newly supplied salary replaces the whole range, not just one bound.
  if(groups.salary.some(key=>current[key]!=null))
    for(const key of groups.salary)request[key]=current[key]??null;
  const changed=previous.role && current.role && !sameRole(previous.role,current.role);
  const pending=previous.status==="confirming";
  let fields=[];
  if(changed){
    request.category=current.category || roleCategory(current.role);
    request.nationality_visa_needs=current.nationality_visa_needs??null;
    fields=Object.keys(groups).filter(group=>has(previous,group) && has(request,group));
  }else if(pending){
    fields=(previous.confirmation_fields || Object.keys(groups)).filter(group=>groups[group] && has(request,group));
    if(answer==="yes")fields=[];
    if(answer==="no"){
      for(const group of fields)for(const key of groups[group])request[key]=null;
      fields=[];
    }
  }
  return {request,fields};
}
export function confirmationText(request,fields,lang){
  const ar=lang==="ar";
  const salary=request.salary_range_text ||
    `${request.salary_min ?? "?"}${request.salary_max!=null && request.salary_max!==request.salary_min?"–"+request.salary_max:""} ${ar?"د.ك / شهرياً":"KD/month"}`;
  const values={area:localizedAdArea(request.area,lang),company:request.company_name,salary,start:request.start_date};
  const labels=ar?{area:"المنطقة",company:"الشركة",salary:"الراتب",start:"موعد البدء"}:
    {area:"area",company:"company",salary:"salary",start:"start date"};
  const details=fields.map(field=>`${labels[field]} (${plainText(values[field],500,false)})`).join(ar?"، ":", ");
  const role=plainText(requestRoleLabel(request,lang),80);
  return ar?`لوظيفة ${role}، أعتمد هذه التفاصيل: ${details}؟ رد بنعم أو أرسل التعديلات.`
    :`For ${role}, should I use these details: ${details}? Reply yes or send the changes.`;
}
