import assert from "node:assert/strict";
import { bilingualVersions, bilingualIssue, textLanguage } from "../public/bilingual-text.js";
import { localizedAdTitle, localizedAdNote, adPageMetadata } from "../public/ad-labels.js";
import { FEE_PATTERN, OUT_OF_SCOPE } from "../public/config.js";
import { adCard } from "../server/ad-presentation.js";
import { backfillBilingualText } from "../server/bilingual-backfill.js";
import { legacyCustomTitleFlag, customTitleExpression } from "../server/ad-columns.js";

assert.equal(legacyCustomTitleFlag({kind:"hiring",category:"kitchen",job_title_custom:true}),false);
assert.equal(legacyCustomTitleFlag({kind:"hiring",category:"other",job_title_custom:true}),true);
assert.equal(legacyCustomTitleFlag({kind:"seeking",category:"kitchen",job_title_custom:true}),true);
assert.equal(legacyCustomTitleFlag({kind:"seeking",category:"kitchen",job_title_custom:false}),false);
assert.throws(()=>customTitleExpression("untrusted input"),/Unsupported internal ad alias/);

const ad = { kind:"seeking",category:"kitchen",job_title_custom:true,job_title:"Food prep supervisor",
  description:"Experienced in a busy kitchen.",title_en:"Food prep supervisor",title_ar:"مشرف تحضير طعام",
  note_en:"Experienced in a busy kitchen.",note_ar:"لدي خبرة في مطبخ مزدحم.",poster_name:"Fixture",area:"Hawalli",salary:null };
for (const language of ["en","ar"]) {
  assert.equal(localizedAdTitle(ad,language),ad[`title_${language}`]);
  assert.equal(localizedAdNote(ad,language),ad[`note_${language}`]);
  assert.ok(adCard(ad,{language}).includes(ad[`title_${language}`]));
  assert.ok(adCard(ad,{language}).includes(ad[`note_${language}`]));
  assert.ok(adPageMetadata(ad,language).title.includes(ad[`title_${language}`]));
}
assert.equal(localizedAdTitle({...ad,title_ar:null},"ar"),ad.title_en);
assert.equal(localizedAdNote({...ad,note_en:null},"en"),ad.note_ar);
assert.equal(localizedAdNote({description:"Legacy only"},"ar"),"Legacy only");
assert.equal(textLanguage("Food prep supervisor"),"en");
assert.equal(textLanguage("مشرف تحضير طعام"),"ar");
const legacy=bilingualVersions({job_title:"مشرف تحضير طعام",description:"English note"});
assert.equal(legacy.title_ar,"مشرف تحضير طعام");assert.equal(legacy.title_en,null);assert.equal(legacy.note_en,"English note");
const nullColumns=bilingualVersions({job_title:"مشرف تحضير طعام",description:"English note",title_en:null,title_ar:null,note_en:null,note_ar:null});
assert.deepEqual(nullColumns,legacy);
const previous={...ad,job_title:"Old title",description:"Old note"};
assert.equal(bilingualVersions({job_title:"Updated title",description:"Updated note"},previous).note_ar,ad.note_ar);
assert.equal(bilingualVersions({description:""},previous).note_en,null);
const rules={custom:true,feePattern:FEE_PATTERN,scopePattern:OUT_OF_SCOPE};
assert.equal(bilingualIssue(ad,rules),null);
for(const [field,value,error] of [
  ["title_ar","Driver","eScope"],["title_ar","x".repeat(41),"eJobOther"],["title_ar","12345","eId"],
  ["note_ar","deposit required","eFees"],["note_ar","123456789012","eId"],["note_ar","x".repeat(801),"eDetails"],
  ["note_en",{},"eDetails"]
]) assert.deepEqual(bilingualIssue({...ad,[field]:value},rules),{field,error});
assert.equal(bilingualIssue({...ad,kind:"hiring",note_ar:"قصير"},rules).error,"eDetails");

let pending=true, writes=[];
const pool={query:async(sql,params)=>{
  if(sql.includes("information_schema.columns"))return {rows:[{count:4}]};
  if(sql.startsWith("select"))return {rows:pending?[{id:"fixture",job_title:"مشرف مطبخ",description:"English note",job_title_custom:true,category:"kitchen"}]:[]};
  writes.push(params);pending=false;return {rowCount:1};
}};
await backfillBilingualText(pool);await backfillBilingualText(pool);
assert.equal(writes.length,1);
assert.deepEqual(writes[0].slice(1,5),[null,"مشرف مطبخ","English note",null]);
console.log("PASS manual bilingual selection/fallback, unchanged legacy text, Arabic-script classification, validation of both versions and repeat-safe data backfill; no AI or database/provider calls.");
