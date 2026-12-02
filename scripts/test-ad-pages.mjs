// Full canonical-host HTTP routes in production mode; development database only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { unusedPort } from "./test-browser.mjs";
import { safeRequestFailure } from "../server/request-error.js";
import { adDetailPage } from "../server/ad-detail-page.js";
import { BILINGUAL_AD_COLUMNS, customTitleExpression } from "../server/ad-columns.js";
import { backfillBilingualText } from "../server/bilingual-backfill.js";

const synthetic = new ReferenceError("private@example.invalid secret-code-123456");
synthetic.stack = "ReferenceError: private@example.invalid\n    at render (file:///app/server/ad-detail-page.js:23:9)\n    at user (file:///app/uploads/private@example.invalid.js:1:1)";
assert.equal(safeRequestFailure(synthetic,"GET","/a/private@example.invalid?code=123456"),
  "Request failed GET /a/:id ReferenceError server/ad-detail-page.js:23:9");
assert.equal(safeRequestFailure({name:"private@example.invalid",stack:""},"private@example.invalid","/private@example.invalid"),"Request failed OTHER /other Error");
let compatibilityQueries=0;
assert.deepEqual(await backfillBilingualText({query:async()=>{compatibilityQueries++;return{rows:[{count:0}]};}}),{schemaPending:true});
assert.equal(compatibilityQueries,1,"An older schema must not attempt bilingual backfill writes.");

assert.match(process.env.REPLIT_DEV_DATABASE_OID||"",/^\d+$/,"Set the confirmed development database OID.");
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
assert.equal((await pool.query("select oid::text from pg_database where datname=current_database()")).rows[0].oid,process.env.REPLIT_DEV_DATABASE_OID);
const port=await unusedPort(),marker=`ad-page-${randomUUID()}`,email=`${marker}@example.invalid`;
const server=spawn(process.execPath,["server/index.js"],{env:{
  ...process.env,PORT:String(port),NODE_ENV:"production",REPLIT_DEPLOYMENT:"1",
  SESSION_SECRET:randomUUID(),WHATSAPP_TOKEN:"",WHATSAPP_PHONE_NUMBER_ID:"",
  RESEND_API_KEY:"",resend_api_key:"",EMAIL_FROM:"",ADMIN_IDS:""
},stdio:["ignore","ignore","pipe"]});
let serverErrors="",accountId;
server.stderr.on("data",data=>{serverErrors+=data.toString();});
const get=path=>new Promise((resolve,reject)=>{
  const req=request({hostname:"127.0.0.1",port,path,headers:{host:"servekuwait.com","x-forwarded-proto":"https","user-agent":"ServeKuwaitAdPageAuditBot/1.0"}},res=>{
    let body="";res.setEncoding("utf8");res.on("data",chunk=>body+=chunk);
    res.on("end",()=>resolve({status:res.statusCode,body,headers:res.headers}));
  });req.on("error",reject);req.setTimeout(10000,()=>req.destroy(new Error("Ad page request timed out.")));req.end();
});
try {
  const missingColumns=await pool.query(`with ads as (select 'Original worker note'::text as description)
    select ${BILINGUAL_AD_COLUMNS} from ads`);
  assert.deepEqual(missingColumns.rows[0],{title_en:null,title_ar:null,note_en:null,note_ar:null},
    "The production projection must also work when the bilingual columns do not exist.");
  const partialColumns=await pool.query(`with ads as (select 'English title'::text as title_en)
    select ${BILINGUAL_AD_COLUMNS} from ads`);
  assert.deepEqual(partialColumns.rows[0],{title_en:"English title",title_ar:null,note_en:null,note_ar:null},
    "A partly upgraded schema must preserve available versions and return null for absent columns.");
  console.log("PASS absent bilingual SQL columns return null; startup backfill safely defers without DDL or writes.");
  for(const [projection,expected] of [
    ["true as job_title_custom",true],
    ["false as job_title_custom",false],
    ["false as job_title_custom, true as job_title_manual",true],
    ["true as job_title_custom, null::boolean as job_title_manual",true],
    ["true as job_title_custom, false as job_title_manual",true],
    ["false as job_title_custom, false as job_title_manual",false]
  ]){
    const compatibility=await pool.query(`with ads as (select ${projection})
      select ${customTitleExpression()} as custom from ads`);
    assert.equal(compatibility.rows[0].custom,expected,"Nullable manual flags must preserve old and new custom-title semantics.");
  }
  let ready=false;
  for(let i=0;i<150;i++){
    if(server.exitCode!==null)throw new Error("Isolated production-mode server exited.");
    try{if((await get("/health")).status===200){ready=true;break;}}catch{}
    await delay(50);
  }
  assert.ok(ready);
  // Insert AFTER startup so its legacy-text backfill cannot conceal null versions.
  accountId=(await pool.query("insert into accounts(email) values($1) returning id",[email])).rows[0].id;
  const variants=[
    {name:"legacy",job:"Food prep supervisor",category:"kitchen",custom:true,description:"Legacy worker details remain available.",title_en:null,title_ar:null,note_en:null,note_ar:null},
    {name:"bilingual",job:"Food prep supervisor",category:"kitchen",custom:true,description:"English worker details remain available.",title_en:"Food prep supervisor",title_ar:"مشرف تحضير الطعام",note_en:"English worker details remain available.",note_ar:"عامل ذو خبرة متاح للعمل في مطبخ محلي."},
    {name:"preset",job:"Barista",category:"cafe",custom:false,description:"Experienced cafe worker available.",title_en:null,title_ar:null,note_en:null,note_ar:null}
  ];
  for(const variant of variants){
    const row=(await pool.query(`insert into ads(account_id,kind,lang,category,job_title,job_title_custom,title,description,poster_name,whatsapp,
      area,can_transfer,experience_band,languages_spoken,residency_title,title_en,title_ar,note_en,note_ar,created_at)
      values($1,'seeking','en',$2,$3,$4,$3,$5,$6,'96510000000','Hawalli','ready','5+',ARRAY['en','ar']::text[],'Food service',
      $7,$8,$9,$10,now()-interval '2 days') returning *`,
      [accountId,variant.category,variant.job,variant.custom,variant.description,marker,variant.title_en,variant.title_ar,variant.note_en,variant.note_ar])).rows[0];
    for(const language of ["","en","ar"]){
      const response=await get(`/a/${row.id}${language?`?lang=${language}`:""}`);
      assert.equal(response.status,200,`${variant.name} ${language||"default"} full ad HTTP route must render.`);
      assert.match(response.headers["content-type"],/text\/html/);
      assert.match(response.body,/<meta name="robots" content="noindex">/);
      assert.ok(!response.body.includes("96510000000"),"Anonymous worker pages never disclose contacts.");
      assert.ok(!response.body.includes("https://wa.me/"),"Contact requires an employer session.");
      const expectedTitle=variant.name==="bilingual"&&language==="ar"?variant.title_ar
        : variant.name==="preset"&&language==="ar"?"باريستا":variant.job;
      const expectedNote=variant.name==="bilingual"&&language==="ar"?variant.note_ar:variant.description;
      assert.ok(response.body.includes(expectedTitle));assert.ok(response.body.includes(expectedNote));
      assert.match(response.body,language==="ar"?/<html lang="ar" dir="rtl">/:/<html lang="en" dir="ltr">/);
    }
    if(variant.name==="legacy"){
      const saved=(await pool.query("select title_en,title_ar,note_en,note_ar from ads where id=$1",[row.id])).rows[0];
      assert.deepEqual(saved,{title_en:null,title_ar:null,note_en:null,note_ar:null},"Read routes do not rewrite legacy ads.");
      const missingVersions={...row};for(const key of ["title_en","title_ar","note_en","note_ar"])delete missingVersions[key];
      const page=adDetailPage(missingVersions,{language:"ar",hostname:"servekuwait.com"});
      assert.equal(page.status,200);assert.ok((await page.text()).includes(variant.description));
    }
    console.log(`PASS production-mode canonical-host worker route: ${variant.name}, default + EN + AR, noindex/contact gating.`);
  }
  assert.equal((await get(`/a/${randomUUID()}`)).status,404);
  assert.equal(serverErrors,"","Production-mode routes must not log exceptions.");
  console.log("PASS legacy/null/absent and bilingual ad pages, safe error diagnostics, no real deliveries or production writes.");
} finally {
  server.kill("SIGTERM");
  if(accountId)await pool.query("delete from accounts where id=$1",[accountId]);
  await pool.end();
}
