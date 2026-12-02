import assert from "node:assert/strict";
import { LANGS } from "../public/config.js";
import { spawn } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { keyedHash } from "../server/security.js";
import { launchBrowser, unusedPort } from "./test-browser.mjs";

const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2});
const expected=process.env.REPLIT_DEV_DATABASE_OID;
assert.match(expected||"",/^\d+$/);
assert.equal((await pool.query("select oid::text from pg_database where datname=current_database()")).rows[0].oid,expected);
const marker=`launch-ui-${randomUUID().slice(0,8)}`,emails=["worker","employer","admin"].map(name=>`${marker}-${name}@example.invalid`);
const phones=[0,1,2].map(()=>`9651${randomInt(1000000,9999999)}`),port=await unusedPort(),origin=`http://localhost:${port}`;
const child=spawn(process.execPath,["server/index.js"],{env:{...process.env,PORT:String(port),NODE_ENV:"development",REPLIT_DEPLOYMENT:"",
  SESSION_SECRET:randomUUID(), // Per-run rate-limit/session isolation; never use the owner's signing key.
  WHATSAPP_LOGIN_ENABLED:"true",WHATSAPP_TOKEN:"",WHATSAPP_PHONE_NUMBER_ID:"",RESEND_API_KEY:"",resend_api_key:"",EMAIL_FROM:"",DEV_FIXED_OTP:"on",SAMPLE_DATA:"on",ADMIN_IDS:emails[2]},stdio:"ignore"});
let browser;
async function ready(){
  for(let i=0;i<150;i++){try{if((await fetch(`${origin}/health`)).ok)return;}catch{}await delay(50);}
  throw new Error("The isolated development UI server did not start.");
}
try {
  await ready();browser=await launchBrowser();
  const {evaluate,click,fill,until,navigate,matrix,viewport,inspect}=browser;
  const visible=selector=>`!!document.querySelector(${JSON.stringify(selector)})?.getClientRects().length`;
  const api=async(path,method="GET",body)=>evaluate(`import("/api.js").then(({requestApi})=>requestApi(${JSON.stringify(path)},${JSON.stringify(method)},${JSON.stringify(body)}))`);
  const accept=async()=>{await until(visible("#confirmActionDialog"),"in-page admin confirmation");await click('#confirmActionDialog [data-confirm="accept"]');};
  async function login(email) {
    await click("#accountBtn");await until(visible("[data-employer-form=identity]"),"email sign-in");
    await fill("[name=method]","email");await fill("[name=email]",email);
    await click("[data-employer-form=identity] [type=submit]");await until(visible("[data-employer-form=code]"),"email code");
    await fill("[name=code]","000000");await click("[data-employer-form=code] [type=submit]");
    await until('!document.querySelector("#employerDialog").open',"verified email");
  }
  await navigate(`${origin}/?lang=en`);
  await until('document.querySelector("#roleWorker")?.getAttribute("aria-pressed")==="true"',"Workers home");
  await click("#roleJob");
  await until(visible("#workerInviteBtn"),"Jobs worker-posting entry");
  await click("#workerInviteBtn");await until(visible("#form"),"worker form");
  await click('[data-worker-category="cafe"]');await click('[data-worker-job="Barista"]');await click("#workerStepNext");
  await fill("#workerNameInput","Launch Worker");await fill("#workerNoteInput",`${marker} worker with cafe experience in Kuwait.`);
  await click("#workerExtraSummary");
  for(const [name,value]of Object.entries({area:"Salmiya",age:"28",salary_s:"240"}))await fill(`[name=${name}]`,value);
  await click("[name=can_transfer][value=ready]");await click("#workerStepNext");await click("#workerInKuwait");
  await until(visible("#workerInlineAuth"),"inline email entry");
  assert.equal(await evaluate('document.querySelector("#workerLoginMethod").value'),"email");
  await matrix("inline email sign-in");await fill("#workerLoginEmail",emails[0]);await click("#workerSendCode");
  await until(visible("#workerCodeStep"),"inline email code");await matrix("inline email code");
  await fill("#workerLoginCode","000000");await click("#workerVerifyPublish");
  await until(visible("#workerContactField"),"required separate WhatsApp contact after email sign-in");
  await matrix("email worker contact form");
  await fill("#workerContactNumber",phones[0].slice(3));await click("#workerStepNext");
  await until(visible("#done"),"email worker published");await click("#manageAds");
  await until(visible("[data-my-ad-action=edit]"),"email My ads");await matrix("email My ads");
  const worker=(await api("/api/account/me")),workerAd=(await api("/api/account/ads")).ads.find(ad=>ad.description.startsWith(marker));
  await click("[data-my-ad-action=edit]");
  await until('!document.querySelector("#post").hidden&&document.querySelector("[name=salary_s]").value==="240"',"worker edit populated");
  assert.equal(await evaluate('document.querySelector("#workerContactNumber").value'),phones[0].slice(3));
  await click("#workerStepNext");await evaluate('document.querySelector(".worker-extra-details").open=true');
  await fill("[name=salary_s]","250");await click("#workerStepNext");await click("#workerStepNext");await until(visible("#done"),"worker edit saved");
  await click("#manageAds");await until(visible("#workerLinkPhone"),"phone linking action");
  await click("#workerLinkPhone");await until(visible("[data-employer-form=link-phone]"),"phone linking dialog");await matrix("phone linking dialog");
  await fill("[data-link-phone] [name=phone]",phones[0].slice(3));await click("[data-employer-form=link-phone] [type=submit]");
  await until(visible("[data-employer-form=link-code]"),"linking code");await matrix("phone linking code");
  await fill("[data-employer-form=link-code] [name=code]","000000");await click("[data-employer-form=link-code] [type=submit]");
  await until('!document.querySelector("#employerDialog").open',"link succeeded");
  const linked=await api("/api/account/me");assert.equal(linked.id,worker.id);assert.equal(linked.phone,phones[0]);
  assert.equal((await pool.query("select whatsapp_verified from ads where id=$1",[workerAd.id])).rows[0].whatsapp_verified,true);
  await click("#workerDeleteAccount");await until(visible("#confirmActionDialog"),"worker delete confirmation");
  await matrix("account delete confirmation");
  await click('#confirmActionDialog [data-confirm="cancel"]');assert.equal((await api("/api/account/me")).authenticated,true);
  await click("#workerDeleteAccount");await until(visible("#confirmActionDialog"),"worker delete confirmation reopened");
  await click('#confirmActionDialog [data-confirm="accept"]');await until('document.querySelector("#accountBtn")?.textContent==="Sign in"',"worker deleted");
  assert.equal((await fetch(`${origin}/a/${workerAd.id}`)).status,404);

  await login(emails[1]);await until(visible("#myAds"),"new email account without profile");
  await click("#backFromMyAds");await click("#roleWorker");await click("#postBtn");
  await until(visible("[data-employer-form=profile]"),"required employer profile");
  await matrix("email business profile");
  for(const [name,value]of Object.entries({name:`${marker} Cafe`,area:"Salmiya",about:"Launch test cafe in Kuwait.",whatsapp_number:phones[1].slice(3)}))await fill(`[data-employer-form=profile] [name=${name}]`,value);
  await click("[data-employer-form=profile] [type=submit]");
  await until('!document.querySelector("#post").hidden&&!document.querySelector("#employerDialog").open',"profile saved, job form");
  const employer=await api("/api/account/me");assert.equal(employer.phone,"");assert.equal(employer.business.whatsapp_verified,false);
  assert.equal(await evaluate('document.querySelector("#posterField").hidden'),true);
  assert.equal(await evaluate('document.querySelector("#areaField").hidden'),false,"Job branch location is an optional visible field.");
  assert.equal(await evaluate('document.querySelector("#form").elements.area.value'),employer.business.area);
  for(const [name,value]of Object.entries({category:"cafe",job_title:"Barista",salary_h:"220",description:`${marker} cafe needs a barista already living in Kuwait.`}))await fill(`[name=${name}]`,value);
  await click("[name=isBusiness]");await click("[name=noFees]");await click("#submitBtn");await until(visible("#done"),"email employer job published");
  const job=(await api("/api/employer/ads")).ads.find(ad=>ad.description.startsWith(marker));
  await click("#manageAds");await until(visible("[data-employer-action=delete-account]"),"email My business");await matrix("email My business");
  assert.equal(await evaluate('!!document.querySelector("#myBusiness [data-account-verified=email]")'),true);
  assert.equal(await evaluate('!!document.querySelector("#myBusiness [data-account-verified=whatsapp]")'),false);
  assert.equal(await evaluate('!!document.querySelector("#myBusiness .account-verification-notice")'),true);
  await click("#myBusiness [data-employer-action=link-phone]");
  await until(visible("[data-employer-form=link-phone]"),"verify displayed business contact");
  assert.equal(await evaluate('document.querySelector("[data-link-phone] [name=phone]").value'),phones[1].slice(3));
  await click("#closeEmployerDialog");
  await click("[data-employer-action=delete-account]");await until(visible("#confirmActionDialog"),"business delete confirmation");
  await click('#confirmActionDialog [data-confirm="accept"]');await until('document.querySelector("#accountBtn")?.textContent==="Sign in"',"employer account deleted");
  assert.equal((await fetch(`${origin}/b/${employer.business.slug}`)).status,404);assert.equal((await fetch(`${origin}/a/${job.id}`)).status,404);

  await navigate(`${origin}/admin?lang=en`);await until(visible("#adminLogin"),"admin sign-in shell");await login(emails[2]);
  await until(visible("#blockForm"),"verified email admin");await matrix("admin moderation");
  const fixture={kind:"seeking",lang:"en",category:"cafe",job_title:"Barista",area:"Salmiya",salary:200,benefits:[],can_transfer:"ready",residency_title:null,
    description:`${marker} moderation fixture for a service worker.`,poster_name:"Launch Admin Fixture",whatsapp:phones[2],age:30,in_kuwait:true};
  const adminAd=await api("/api/ads","POST",fixture);
  const report=async(count)=>evaluate(`(async()=>{const me=await fetch("/api/account/me").then(r=>r.json());for(let i=1;i<=${count};i++){const response=await fetch("/api/ads/${adminAd.id}/report",{method:"POST",headers:{"X-CSRF-Token":me.csrfToken,"X-Forwarded-For":"198.18.33."+i}});if(!response.ok)throw new Error("Fixture report failed")}})()`);
  await report(3);await fill("#lang","en");await until(visible(`[data-ad-action=restore][data-id="${adminAd.id}"]`),"reported ad in moderation");
  await matrix("admin reported ad");
  await click(`[data-ad-action=restore][data-id="${adminAd.id}"]`);await until(`!document.querySelector('[data-id="${adminAd.id}"]')`,"restored ad leaves queue");
  await report(1);await fill("#lang","en");await until(visible(`[data-ad-action=hide][data-id="${adminAd.id}"]`),"reported live ad");
  await click(`[data-ad-action=hide][data-id="${adminAd.id}"]`);await until(visible("#confirmActionDialog"),"hide confirmation");
  await click('#confirmActionDialog [data-confirm="cancel"]');assert.equal((await fetch(`${origin}/a/${adminAd.id}`)).status,200);
  await click(`[data-ad-action=hide][data-id="${adminAd.id}"]`);await accept();await until(visible(`[data-ad-action=restore][data-id="${adminAd.id}"]`),"admin hide");
  await fill("#blockForm [name=type]","email");await fill("#blockValue","not-an-email");await click("#blockForm [type=submit]");
  await until('document.querySelector("#blockValue").getAttribute("aria-invalid")==="true"',"invalid admin email highlighted");
  assert.equal(await evaluate('document.querySelector("#blockValue").getAttribute("aria-invalid")'),"true");
  const blockedEmail=`blocked@${marker}.example.invalid`;await fill("#blockValue",blockedEmail);await click("#blockForm [type=submit]");await accept();
  await until('!!document.querySelector("[data-unblock]")',"admin block");
  const block=(await api("/api/admin/blocks")).blocks.find(item=>item.label.endsWith(`@${marker}.example.invalid`));assert.ok(block);
  await evaluate('window.confirm=window.alert=window.prompt=()=>{throw new Error("Native browser dialog used")}');
  await fill("#lang","ar");
  await until(visible(`[data-unblock="${block.id}"]`),"Arabic admin actions");
  await click(`[data-unblock="${block.id}"]`);await until(visible("#confirmActionDialog"),"unblock confirmation");
  assert.equal(await evaluate('document.querySelector("#confirmActionDialog").dir'),"rtl");
  await inspect("Arabic admin confirmation","ar",375);
  await click('#confirmActionDialog [data-confirm="cancel"]');assert.ok((await api("/api/admin/blocks")).blocks.some(item=>item.id===block.id));
  await fill("#lang","en");
  await until(visible(`[data-unblock="${block.id}"]`),"English admin actions");
  await click(`[data-unblock="${block.id}"]`);await accept();await until(`!document.querySelector('[data-unblock="${block.id}"]')`,"admin unblock");
  await click(`[data-ad-action=delete][data-id="${adminAd.id}"]`);await accept();await until(`!document.querySelector('[data-id="${adminAd.id}"]')`,"admin delete");
  assert.equal((await fetch(`${origin}/a/${adminAd.id}`)).status,404);
  await click("#adminLogout");await until(visible("#adminLogin"),"admin logout");

  for(const path of ["/privacy","/missing-launch-page","/admin"]) {
    for(const width of [375,1280]){await viewport(width);for(const {code:language} of LANGS){
      await navigate(`${origin}${path}?lang=${language}`);await until(`document.documentElement.lang==="${language}"`,"localized public screen");
      if(path==="/admin")await until(visible("#adminLogin"),"localized admin login");
      await inspect(path.slice(1),language,width);
    }}
    console.log(`PASS 375px + desktop, enabled languages: ${path}`);
  }
  assert.deepEqual(browser.errors,[],"No uncaught browser exceptions");assert.deepEqual(browser.cspErrors,[],"No CSP violations");
  console.log("PASS email worker/employer posting and editing, safe phone linking, both account-deletion buttons, admin login/actions/logout and enabled-language responsive launch screens.");
}catch(error){if(browser)await browser.screenshot("launch-ui-failure").catch(()=>{});throw error;}
finally{
  await browser?.close();child.kill("SIGTERM");await Promise.race([new Promise(resolve=>child.once("exit",resolve)),delay(2000)]);
  if(child.exitCode===null)child.kill("SIGKILL");
  await pool.query("delete from accounts where email=any($1::text[]) or phone=any($2::text[])",[emails,phones]);
  await pool.query("delete from employer_otp_challenges where email=any($1::text[]) or phone=any($2::text[])",[emails,phones]);
  await pool.query("delete from employer_otp_send_events where phone_hash=any($1::text[])",
    [[...emails.map(value=>keyedHash(value,"otp-email")),...phones.map(value=>keyedHash(value,"otp-phone"))]]);
  await pool.query("delete from blocked_identities where identity_hash=$1",[keyedHash(`blocked@${marker}.example.invalid`,"blocked-identity")]);
  await pool.end();
}
