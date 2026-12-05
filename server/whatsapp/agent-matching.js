import {CATEGORIES,OUT_OF_SCOPE} from "../../public/config.js";
import {localizedAdTitle} from "../../public/ad-labels.js";

const normalize=value=>String(value || "").normalize("NFKD").toLowerCase()
  .replace(/\p{M}/gu,"").replace(/[أإآٱ]/g,"ا").replace(/ى/g,"ي")
  .replace(/[^\p{L}\p{N}]+/gu," ").trim().replace(/\s+/g," ");
const aliases=new Map(),roles=new Map();
const merged={"Host / hostess":"Host",Saleswoman:"Salesman"};
for(const category of CATEGORIES)for(const title of category.titles || []){
  const key=normalize(merged[title] || title);
  if(!roles.has(key))roles.set(key,{title:merged[title] || title,category:category.key});
  for(const alias of [title,localizedAdTitle({job_title:title,category:category.key},"ar")])
    aliases.set(normalize(alias),key);
}
for(const [title,extra] of [
  ["Barista",["baristas","coffee maker","صانع قهوة","صانع القهوة"]],
  ["Café attendant",["cafe staff","coffee staff","cafe / coffee staff","cafe crew","coffee shop staff","موظف مقهى","عامل مقهى","طاقم المقهى"]],
  ["Cook",["cooks","chef","طاهي","طاه"]],
  ["Waiter",["waiters","waitress","waitresses"]],
  ["Cleaner (commercial)",["cleaner","commercial cleaner","cleaners"]],
  ["Restaurant crew",["service crew"]],
  ["Salesman",["sales assistant","sales staff","sales associate"]]
])for(const alias of extra)aliases.set(normalize(alias),normalize(title));

// Explicit, conservative skill neighbours only. Sharing a category is NOT
// sufficient (notably juice/dessert staff must never pad a barista search).
const relatedPairs=[
  ["Barista","Café attendant"],["Cook","Assistant cook"],["Cook","Food prep / commis"],
  ["Assistant cook","Food prep / commis"],["Waiter","Restaurant crew"],
  ["Waiter","Captain / head waiter"],["Cleaner (commercial)","Cleaning company staff"],
  ["Barber","Hair stylist"]
].map(pair=>pair.map(normalize));
const generic=new Set(["","other","something else","اخر","اخري"]);
const identity=value=>aliases.get(normalize(value)) || "custom:"+normalize(value);
export const sameRole=(a,b)=>identity(a)===identity(b);
export const roleCategory=role=>roles.get(identity(role))?.category || null;
function workerRoles(worker){
  const custom=worker.job_title_custom || worker.job_title_manual || worker.category==="other";
  const values=custom
    ? [worker.title_en,worker.title_ar,worker.job_title].filter(v=>!generic.has(normalize(v)))
    : [worker.job_title];
  const result=new Set();
  for(const value of values.filter(Boolean)){
    if(OUT_OF_SCOPE.test(value))continue;
    result.add(identity(value));
    // Explicit multi-role custom titles may satisfy either role, but never
    // split a known preset such as "Juice / dessert bar staff".
    if(custom && !aliases.has(normalize(value))){
      for(const part of value.split(/\s+(?:&|and|و|\+|\/)\s+|[,،;]/iu))
        if(!generic.has(normalize(part)))result.add(identity(part));
    }
  }
  return result;
}
export function requestRoleLabel(request,lang){
  const role=roles.get(identity(request.role));
  return role?localizedAdTitle({job_title:role.title,category:role.category},lang):request.role;
}
export function selectWorkerMatches(request,workers,now=new Date()){
  if(OUT_OF_SCOPE.test(request.role || ""))return {tier:"out_of_scope",workers:[],localCount:0};
  if(generic.has(normalize(request.role)))return {tier:"none",workers:[],localCount:0};
  const key=identity(request.role),seen=new Set();
  const live=workers.filter(w=>{
    if(w.kind!=="seeking" || w.hidden || !(new Date(w.expires_at)>now) ||
        !/^[a-f0-9-]{36}$/i.test(w.id) || seen.has(w.id))return false;
    seen.add(w.id);return true;
  }).map(w=>({w,roles:workerRoles(w)}));
  const local=w=>!!request.area && request.area!=="Other" && w.area===request.area;
  const ordered=rows=>rows.map(x=>x.w).sort((a,b)=>
    Number(local(b))-Number(local(a)) ||
    (Date.parse(b.created_at)||0)-(Date.parse(a.created_at)||0)).slice(0,3);
  const exact=ordered(live.filter(x=>x.roles.has(key) &&
    (!key.startsWith("custom:") || !request.category || x.w.category===request.category)));
  if(exact.length)return {tier:"same_role",workers:exact,localCount:exact.filter(local).length};
  const category=request.category || roles.get(key)?.category;
  const neighbours=new Set(relatedPairs.flatMap(([a,b])=>a===key?[b]:b===key?[a]:[]));
  const related=ordered(live.filter(x=>category && x.w.category===category &&
    [...x.roles].some(role=>neighbours.has(role))));
  return {tier:related.length?"related":"none",workers:related,localCount:related.filter(local).length};
}
