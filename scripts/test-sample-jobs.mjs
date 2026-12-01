import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { seedSampleJobs, listSampleJobs, findSample } from "../server/sample-jobs.js";
import { SAMPLE_JOB_CATALOG } from "../public/sample.js";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
assert.match(process.env.REPLIT_DEV_DATABASE_OID || "", /^\d+$/);
assert.equal((await pool.query("select oid::text from pg_database where datname=current_database()")).rows[0].oid,
  process.env.REPLIT_DEV_DATABASE_OID, "Refuse a database other than confirmed development.");
const marker = `sample-test-${randomUUID()}`, fixtureId = `sample-job-${marker}`, children = [];
let accountId;
const originalSetting = process.env.SAMPLE_DATA;
async function start(setting) {
  const socket = createServer(); await new Promise(resolve=>socket.listen(0,"127.0.0.1",resolve));
  const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
  const env={...process.env,NODE_ENV:"production",REPLIT_DEPLOYMENT:"1",PORT:String(port),
    WHATSAPP_TOKEN:"",RESEND_API_KEY:"",resend_api_key:""};
  if(setting===undefined)delete env.SAMPLE_DATA;else env.SAMPLE_DATA=setting;
  const child=spawn(process.execPath,["server/index.js"],{env,stdio:"ignore"});children.push(child);
  const origin=`http://127.0.0.1:${port}`;
  for(let i=0;i<150;i++){
    if(child.exitCode!==null)throw new Error("Production-like sample server failed to start.");
    try{if((await fetch(`${origin}/health`)).ok)return origin;}catch{}
    await delay(50);
  }
  throw new Error("Sample test server did not start.");
}
try {
  process.env.SAMPLE_DATA="on";
  const fixture={...SAMPLE_JOB_CATALOG[0],id:fixtureId,description:marker};
  await Promise.all([seedSampleJobs(pool,[fixture]),seedSampleJobs(pool,[fixture]),seedSampleJobs(pool,[fixture])]);
  const first=(await pool.query("select * from sample_jobs where id=$1",[fixtureId])).rows[0];
  await seedSampleJobs(pool,[{...fixture,description:"must not overwrite"}]);
  assert.deepEqual((await pool.query("select * from sample_jobs where id=$1",[fixtureId])).rows,[first]);
  await pool.query("update sample_jobs set expires_at=now()-interval '1 minute' where id=$1",[fixtureId]);
  await seedSampleJobs(pool,[fixture]);
  assert.equal(await findSample(pool,fixtureId),null,"Restart must not renew expired samples.");
  assert.ok(!(await listSampleJobs(pool)).some(ad=>ad.id===fixtureId));
  process.env.SAMPLE_DATA="off";
  await seedSampleJobs(pool,[{...fixture,id:`${fixtureId}-off`}]);
  assert.equal((await pool.query("select id from sample_jobs where id=$1",[`${fixtureId}-off`])).rowCount,0);
  assert.deepEqual(await listSampleJobs(pool),[]);
  process.env.SAMPLE_DATA="on";

  // A deliberately older real opening must still precede newly seeded examples.
  accountId=(await pool.query("insert into accounts(email) values($1) returning id",[`${marker}@example.invalid`])).rows[0].id;
  const business=(await pool.query(`insert into businesses(account_id,phone,slug,name,area,about)
    values($1,'96510000000',$2,'Sample Test Real Business','Salmiya','Isolated test fixture') returning id`,[accountId,marker])).rows[0].id;
  const realId=(await pool.query(`insert into ads(account_id,business_id,category,job_title,title,area,salary,description,poster_name,whatsapp,created_at)
    values($1,$2,'cafe','Barista','Barista','Salmiya',200,$3,'Sample Test Real Business','96510000000',now()-interval '10 days') returning id`,
    [accountId,business,marker])).rows[0].id;
  const [origin]=await Promise.all([start(),start()]);
  const seeded=await pool.query("select id,created_at,expires_at from sample_jobs where id=any($1::text[]) order by id",[SAMPLE_JOB_CATALOG.map(ad=>ad.id)]);
  assert.equal(seeded.rowCount,9);
  await start();
  assert.deepEqual((await pool.query("select id,created_at,expires_at from sample_jobs where id=any($1::text[]) order by id",[SAMPLE_JOB_CATALOG.map(ad=>ad.id)])).rows,seeded.rows);
  const listings=await fetch(`${origin}/api/ads`).then(r=>r.json());
  const samples=listings.filter(ad=>ad.is_sample);
  assert.equal(samples.length,9);assert.ok(samples.every(ad=>ad.kind==="hiring"&&ad.whatsapp===null));
  const firstSample=listings.findIndex(ad=>ad.is_sample);
  assert.ok(listings.findIndex(ad=>ad.id===realId)<firstSample);
  assert.ok(listings.slice(firstSample).every(ad=>ad.is_sample));
  for(const lang of ["en","ar"]) {
    const response=await fetch(`${origin}/a/sample-job-01?lang=${lang}`),html=await response.text();
    assert.equal(response.status,200);assert.match(html,/Sample/);assert.match(html,/نموذجي/);
    assert.match(html,/noindex/);assert.doesNotMatch(html,/wa\.me\/|00000000|JobPosting/);
    assert.ok(html.includes(lang==="en"?"not a real opening":"ليست فرصة عمل حقيقية"));
  }
  assert.equal((await fetch(`${origin}/a/sample-worker-01`)).status,404);
  const contact=await fetch(`${origin}/contact/sample-job-01`,{redirect:"manual"});
  assert.equal(contact.status,404);assert.equal(contact.headers.get("location"),null);
  assert.ok(!(await fetch(`${origin}/sitemap.xml`).then(r=>r.text())).includes("sample-job-"));
  const off=await start("off");
  assert.ok(!(await fetch(`${off}/api/ads`).then(r=>r.json())).some(ad=>ad.is_sample));
  assert.equal((await fetch(`${off}/a/sample-job-01`)).status,404);
  assert.ok((await fetch(`${off}/api/ads`).then(r=>r.json())).some(ad=>ad.id===realId),"Off switch must not hide real ads.");
  console.log("PASS sample jobs: production defaults, concurrent/repeat insert-only startup, stable dates, expiry, no contacts, bilingual notices, real-first ordering, noindex/sitemap and off switch.");
} finally {
  if(originalSetting===undefined)delete process.env.SAMPLE_DATA;else process.env.SAMPLE_DATA=originalSetting;
  for(const child of children){child.kill("SIGTERM");await Promise.race([new Promise(resolve=>child.once("exit",resolve)),delay(1500)]);if(child.exitCode===null)child.kill("SIGKILL");}
  await pool.query("delete from sample_jobs where id=any($1::text[])",[[fixtureId,`${fixtureId}-off`]]);
  if(accountId)await pool.query("delete from accounts where id=$1",[accountId]);
  await pool.end();
}
