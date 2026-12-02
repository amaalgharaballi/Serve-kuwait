// Development-only regression for retiring samples without touching real data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { retireSampleJobs } from "../server/sample-jobs.js";
import { launchBrowser } from "./test-browser.mjs";

const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
assert.match(process.env.REPLIT_DEV_DATABASE_OID||"",/^\d+$/);
assert.equal((await pool.query("select oid::text from pg_database where datname=current_database()")).rows[0].oid,process.env.REPLIT_DEV_DATABASE_OID);
const marker=`retired-samples-${randomUUID()}`,children=[];
let accountId,browser;
async function start(){
  const socket=createServer();await new Promise(r=>socket.listen(0,"127.0.0.1",r));
  const port=socket.address().port;await new Promise(r=>socket.close(r));
  const child=spawn(process.execPath,["server/index.js"],{env:{...process.env,PORT:String(port),NODE_ENV:"production",REPLIT_DEPLOYMENT:"1",SAMPLE_DATA:"on",WHATSAPP_TOKEN:"",RESEND_API_KEY:"",resend_api_key:""},stdio:"ignore"});
  children.push(child);const origin=`http://127.0.0.1:${port}`;
  for(let i=0;i<150;i++){if(child.exitCode!==null)throw Error("Retirement server did not start");try{if((await fetch(`${origin}/health`)).ok)return origin;}catch{}await delay(50);}
  throw Error("Retirement server timed out");
}
try{
  const originalIds=(await pool.query("select id from ads")).rows.map(row=>row.id);
  accountId=(await pool.query("insert into accounts(email) values($1) returning id",[`${marker}@example.invalid`])).rows[0].id;
  const businessId=(await pool.query(`insert into businesses(account_id,phone,slug,name,area,about)
    values($1,'96510000000',$2,'Sample-named real business','Salmiya','Regression fixture') returning id`,[accountId,marker])).rows[0].id;
  for(const kind of ["hiring","seeking"])await pool.query(`insert into ads(account_id,business_id,kind,category,job_title,title,area,salary,description,note_en,poster_name,whatsapp)
    values($1,$2,$3,'cafe','Barista','Barista','Salmiya',220,$4,$4,'Sample-named real business','96510000000')`,
    [accountId,kind==="hiring"?businessId:null,kind,marker]);
  const fingerprint=async()=>(await pool.query("select id,md5(row_to_json(a)::text) as fingerprint from ads a where account_id=$1 order by id",[accountId])).rows;
  const before=await fingerprint();
  const addLegacy=()=>pool.query(`insert into sample_jobs(id,category,job_title,area,salary,poster_name,description)
    values($1,'cafe','Barista','Salmiya',220,'Retired fictional cafe','Fictional opening')`,[marker]);
  await addLegacy();assert.ok(await retireSampleJobs(pool)>=1);
  assert.equal(await retireSampleJobs(pool),0,"Cleanup is repeat-safe.");
  await addLegacy();const [origin]=await Promise.all([start(),start()]);
  await start();
  assert.equal((await pool.query("select count(*)::int as n from sample_jobs")).rows[0].n,0,"Startup must purge, never recreate, samples even with SAMPLE_DATA=on.");
  assert.deepEqual(await fingerprint(),before,"Real worker/job records, even Sample-named ones, must not change.");
  assert.equal((await pool.query("select id from businesses where id=$1",[businessId])).rowCount,1);
  assert.equal((await pool.query("select id from accounts where id=$1",[accountId])).rowCount,1);
  assert.equal((await pool.query("select id from ads where id=any($1::uuid[])",[originalIds])).rowCount,originalIds.length,"Existing real ads must remain.");
  const listings=await fetch(`${origin}/api/ads`).then(r=>r.json());
  assert.ok(!listings.some(ad=>ad.is_sample||String(ad.id).startsWith("sample-")));
  for(const id of before.map(row=>row.id))assert.ok(listings.some(ad=>ad.id===id));
  for(const path of ["/a/sample-job-01","/a/sample-worker-01","/contact/sample-job-01","/sample.js"]){
    const response=await fetch(origin+path,{redirect:"manual"});assert.equal(response.status,404);
    assert.doesNotMatch(await response.text(),/Sample ad — not a real opening|Sample · نموذجي/);
  }
  assert.ok(!(await fetch(`${origin}/sitemap.xml`).then(r=>r.text())).includes("sample-job-"));
  browser=await launchBrowser("generated-artifacts/retired-samples");
  const {send,evaluate,navigate,until,click,viewport,inspect}=browser;
  await send("Page.addScriptToEvaluateOnNewDocument",{source:`(()=>{
    const native=window.fetch.bind(window),reply=data=>Promise.resolve(new Response(JSON.stringify(data),{status:200,headers:{"content-type":"application/json"}}));
    window.fetch=(input,options={})=>{const url=new URL(typeof input==="string"?input:input.url,location.href);
      if(url.pathname==="/api/ads")return reply([{id:"sample-job-01",kind:"hiring",is_sample:true}]);
      if(url.pathname==="/api/account/me")return reply({authenticated:false,defaultMethod:"email",whatsappLoginEnabled:false});
      if(url.pathname.startsWith("/api/")&&(options.method||"GET")!=="GET")throw Error("No mutations in empty-state browser checks");
      return native(input,options);};
  })();`});
  for(const width of [375,390,1280])for(const lang of ["en","ar"]){
    await viewport(width);await navigate(`${origin}/?tab=jobs&lang=${lang}`);
    await until('!!document.querySelector("[data-empty-post-job]")',"Jobs empty state");
    assert.ok((await evaluate('document.querySelector("#list").innerText')).includes(lang==="ar"?"لا توجد وظائف حالياً. تبي توظف؟ أعلن مجاناً.":"No job openings yet. Hiring? Post one free."));
    await inspect("Jobs empty state",lang,width);
    await click("[data-empty-post-job]");
    await until('document.querySelector("#employerDialog").open',"Empty-state posting opens employer sign-in");
  }
  console.log("PASS sample retirement: repeat/concurrent startup, no reseeding, real worker/job/account/business preservation, retired routes, and EN/AR responsive empty-state posting.");
}finally{
  if(browser)await browser.close();
  for(const child of children){child.kill("SIGTERM");await Promise.race([new Promise(r=>child.once("exit",r)),delay(1500)]);if(child.exitCode===null)child.kill("SIGKILL");}
  await pool.query("delete from sample_jobs where id=$1",[marker]);
  if(accountId)await pool.query("delete from accounts where id=$1",[accountId]);
  await pool.end();
}
