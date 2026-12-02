import assert from "node:assert/strict";
import { LANGS } from "../public/config.js";
import { CATEGORIES } from "../public/config.js";
import { STRINGS } from "../public/i18n.js";
import { displayJobTitle } from "../public/job-titles.js";
import { spawn } from "node:child_process";
import { randomUUID, randomInt } from "node:crypto";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { createTestFetch } from "./test-http.mjs";
import { keyedHash } from "../server/security.js";
import { cleanupExpiredAuth, startCleanup } from "../server/cleanup.js";
import { LAUNCH_STRINGS } from "../public/launch-i18n.js";
import { BRAND_STYLESHEET } from "../public/font-assets.js";

const expectedOid = process.env.REPLIT_DEV_DATABASE_OID;
assert.match(expectedOid || "", /^\d+$/, "Set the confirmed development database OID.");
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
const target = await pool.query("select oid::text from pg_database where datname=current_database()");
assert.equal(target.rows[0].oid, expectedOid, "Refuse any database other than the confirmed development database.");
const fetch = createTestFetch(), children = [], identities = [], ipHashes = new Set(), accountIds = new Set();
const marker = `launch-${randomUUID()}`, adminEmail = `${marker}-admin@example.invalid`;
let ipSequence = 1;
function email(label) { const value = `${marker}-${label}@example.invalid`; identities.push({ method: "email", value }); return value; }
function phone() { const value = `9651${String(randomInt(0, 10_000_000)).padStart(7,"0")}`; identities.push({ method: "phone", value }); return value; }
const adminPhone=phone();
identities.push({ method: "email", value: adminEmail });
async function unusedPort() {
  const socket = createServer(); await new Promise(resolve=>socket.listen(0,"127.0.0.1",resolve));
  const port = socket.address().port; await new Promise(resolve=>socket.close(resolve)); return port;
}
async function start(overrides = {}, mock = false) {
  const port = await unusedPort(), origin = `http://127.0.0.1:${port}`, deliveries = [];
  const child = spawn(process.execPath, [...(mock ? ["--import","./scripts/mock-delivery.mjs"] : []), "server/index.js"], {
    env: {...process.env,PORT:String(port),NODE_ENV:"development",REPLIT_DEPLOYMENT:"",DEV_FIXED_OTP:"on",SAMPLE_DATA:"off",
      WHATSAPP_LOGIN_ENABLED:"true",WHATSAPP_TOKEN:"",WHATSAPP_PHONE_NUMBER_ID:"",RESEND_API_KEY:"",resend_api_key:"",EMAIL_FROM:"",ADMIN_IDS:`${adminEmail},${adminPhone}`,...overrides},
    stdio: ["ignore","pipe","pipe",...(mock ? ["ipc"] : [])]
  });
  const server = { child, origin, deliveries, output: "" }; children.push(server);
  child.stdout.on("data",chunk=>{ server.output+=chunk; });
  child.stderr.on("data",chunk=>{ server.output+=chunk; });
  if (mock) child.on("message",message=>{ if(message.type==="delivery") deliveries.push(message); });
  for(let i=0;i<150;i++) {
    if(child.exitCode!==null) throw new Error("Launch test server exited before becoming ready.");
    try { if((await globalThis.fetch(`${origin}/health`)).ok) return server; } catch {}
    await delay(50);
  }
  throw new Error("Launch test server did not start.");
}
async function deliveryFor(server,recipient) {
  for(let i=0;i<100;i++) {
    const message=server.deliveries.find(item=>item.recipient===recipient);
    if(message) return message;
    await delay(10);
  }
  throw new Error("Mock provider delivery was not observed.");
}
function client(server, ip = `198.18.1.${ipSequence++}`) {
  ipHashes.add(keyedHash(ip,"otp-ip"));
  return {server,cookie:"",ip};
}
async function api(viewer,path,method="GET",body,status=200,extraHeaders={}) {
  const response = await fetch(`${viewer.server.origin}${path}`, {
    method, headers: {...(viewer.cookie?{cookie:viewer.cookie}:{}),"x-forwarded-for":viewer.ip,...(body!==undefined?{"content-type":"application/json"}:{}),...extraHeaders},
    ...(body!==undefined?{body:JSON.stringify(body)}:{})
  });
  assert.equal(response.status,status,`${method} ${path} should return ${status}`);
  const cookie = response.headers.getSetCookie?.().find(value=>value.startsWith("sk_employer_session="));
  if(cookie) viewer.cookie = /Max-Age=0(?:;|$)/.test(cookie) ? "" : cookie.split(";")[0];
  const result = await response.json();
  for(const key of ["code_hash","token_hash","verify_code","delete_token"]) assert.equal(Object.hasOwn(result,key),false);
  return { result,response };
}
async function login(viewer,method,value,code="000000") {
  await api(viewer,"/api/account/otp/request","POST",{method,[method]:value,lang:"en"});
  await api(viewer,"/api/account/otp/verify","POST",{method,[method]:value,code});
  const {result}=await api(viewer,"/api/account/me"); accountIds.add(result.id); return result;
}
function adInput(kind,contact) {
  return {kind,lang:"en",category:"cafe",job_title:"Barista",area:"Salmiya",salary:220,
    benefits:kind==="hiring"?["food"]:[],can_transfer:kind==="seeking"?"ready":null,
    residency_title:null,description:`${marker} has suitable service experience in Kuwait.`,
    poster_name:"Launch Test",whatsapp:contact,age:kind==="seeking"?28:null,
    in_kuwait:kind==="seeking",is_business:kind==="hiring",no_fees:kind==="hiring"};
}
async function ageSends(method,value) {
  await pool.query("update employer_otp_send_events set created_at=now()-interval '61 seconds' where phone_hash=$1",[keyedHash(value,`otp-${method}`)]);
}
function assertHeaders(response, production=false) {
  assert.equal(response.headers.get("x-content-type-options"),"nosniff");
  assert.match(response.headers.get("strict-transport-security")||"",/max-age=31536000/);
  assert.equal(response.headers.get("referrer-policy"),"strict-origin-when-cross-origin");
  const csp=response.headers.get("content-security-policy")||"";
  for(const directive of ["default-src 'self'","style-src 'self'","font-src 'self'","object-src 'none'"]) assert.ok(csp.includes(directive));
  assert.ok(!csp.includes("unsafe-inline")&&!csp.includes("googleapis"));
  if(production) assert.ok(csp.includes("frame-ancestors 'none'"));
}

try {
  for(const language of ["ar","ur","tl"]) assert.deepEqual(Object.keys(LAUNCH_STRINGS[language]).sort(),Object.keys(LAUNCH_STRINGS.en).sort());
  const dev=await start(), visitor=client(dev), worker=client(dev), employer=client(dev), admin=client(dev), stranger=client(dev);
  const me=(await api(visitor,"/api/account/me")).result;
  assert.equal(me.defaultMethod,"email"); assert.equal(me.devFixedEmailOtp,true); assert.equal(me.devFixedOtp,true);
  const noCsrf=await globalThis.fetch(`${dev.origin}/api/account/otp/request`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:email("csrf"),method:"email"})});
  assert.equal(noCsrf.status,403); assert.equal((await noCsrf.json()).error,"csrf_invalid"); assertHeaders(noCsrf);
  await api(visitor,"/api/account/otp/request","POST",{method:"email",email:"invalid"},400);
  const workerEmail=email("worker");
  const workerMe=await login(worker,"email",workerEmail.toUpperCase());
  assert.equal(workerMe.email,workerEmail); assert.equal(workerMe.phone,""); assert.equal(workerMe.business,null);
  for (const invalidBody of [null, [], "invalid"]) await api(worker,"/api/ads","POST",invalidBody,400);
  await api(worker,"/api/ads","POST",adInput("seeking",""),400);
  const contact=phone(), workerAd=(await api(worker,"/api/ads","POST",adInput("seeking",contact),201)).result.id;
  const privateContact=await pool.query("select whatsapp_verified,account_id from ads where id=$1",[workerAd]);
  assert.equal(privateContact.rows[0].whatsapp_verified,false); assert.equal(privateContact.rows[0].account_id,workerMe.id);
  const publicAds=(await api(visitor,"/api/ads")).result;
  assert.equal(publicAds.find(ad=>ad.id===workerAd).whatsapp,null);
  const workerHtml=await globalThis.fetch(`${dev.origin}/a/${workerAd}`).then(r=>r.text());
  assert.ok(!workerHtml.includes(contact)); assert.match(workerHtml,/noindex/);
  await login(stranger,"email",email("stranger"));
  await api(stranger,`/api/account/ads/${workerAd}`,"GET",undefined,404);
  await api(stranger,`/api/ads/${workerAd}`,"PUT",adInput("seeking",phone()),404);
  await api(stranger,`/api/account/ads/${workerAd}/remove`,"DELETE",{},200).then(({result})=>assert.equal(result.removed,false));
  const employerMe=await login(employer,"email",email("employer"));
  await api(employer,"/api/ads","POST",adInput("hiring",phone()),409);
  await api(employer,"/api/account/business","PUT",{name:"Launch Cafe",area:"Salmiya",about:"Test business in Kuwait."},400);
  const employerPhone=phone();
  const profile=(await api(employer,"/api/account/business","PUT",{name:"Launch Cafe",area:"Salmiya",about:"Test business in Kuwait.",whatsapp:employerPhone})).result.business;
  assert.equal(profile.whatsapp_verified,false);
  const hiringInput=adInput("hiring",undefined);
  delete hiringInput.area; delete hiringInput.poster_name; delete hiringInput.whatsapp;
  const jobId=(await api(employer,"/api/ads","POST",hiringInput,201)).result.id;
  for (const path of ["/health","/privacy","/robots.txt","/sitemap.xml",`/a/${jobId}`,`/b/${profile.slug}`]) {
    const head=await globalThis.fetch(`${dev.origin}${path}`,{method:"HEAD"});
    assert.equal(head.status,200); assert.equal(await head.text(),""); assertHeaders(head);
  }
  assert.equal((await globalThis.fetch(`${dev.origin}/a/${"a".repeat(36)}`)).status,404);
  const contactRedirect=await globalThis.fetch(`${dev.origin}/contact/${workerAd}`,{headers:{cookie:employer.cookie},redirect:"manual"});
  assert.equal(contactRedirect.status,302); assert.match(contactRedirect.headers.get("location"),new RegExp(`wa.me/${contact}`));
  const blockedRedirect=await globalThis.fetch(`${dev.origin}/contact/${workerAd}`,{headers:{cookie:worker.cookie},redirect:"manual"});
  assert.equal(blockedRedirect.status,303);
  const changed={...adInput("seeking",contact),description:`${marker} updated worker details suitable for service work.`};
  await api(worker,`/api/ads/${workerAd}`,"PUT",changed);
  await pool.query("update ads set expires_at=now()-interval '1 minute' where id=$1",[workerAd]);
  assert.equal((await api(visitor,"/api/ads")).result.some(ad=>ad.id===workerAd),false);
  assert.equal((await globalThis.fetch(`${dev.origin}/a/${workerAd}`)).status,404);
  assert.equal((await globalThis.fetch(`${dev.origin}/contact/${workerAd}`,{redirect:"manual"})).status,404);
  await api(worker,`/api/account/ads/${workerAd}/renew`,"POST",{});
  assert.equal((await api(visitor,"/api/ads")).result.some(ad=>ad.id===workerAd),true);

  // Same unverified number does not grant ownership to a phone login.
  const phoneVisitor=client(dev);
  await login(phoneVisitor,"phone",contact);
  await api(phoneVisitor,`/api/account/ads/${workerAd}`,"GET",undefined,404);
  const linkedPhone=phone();
  await api(worker,"/api/account/otp/request","POST",{method:"phone",phone:linkedPhone,link:true});
  await api(stranger,"/api/account/otp/verify","POST",{method:"phone",phone:linkedPhone,link:true,code:"000000"},403);
  await api(worker,"/api/account/otp/verify","POST",{method:"phone",phone:linkedPhone,link:true,code:"000000"});
  assert.equal((await api(worker,"/api/account/me")).result.id,workerMe.id);
  const reLogin=client(dev); await ageSends("phone",linkedPhone);
  assert.equal((await login(reLogin,"phone",linkedPhone)).id,workerMe.id);
  await api(reLogin,`/api/account/ads/${workerAd}`);
  // Contact becomes verified only after verifying that exact number, never from email alone.
  await api(reLogin,`/api/ads/${workerAd}`,"PUT",{...changed,whatsapp:linkedPhone});
  assert.equal((await pool.query("select whatsapp_verified from ads where id=$1",[workerAd])).rows[0].whatsapp_verified,true);

  // Archiving phone OTP must not revoke or reinterpret existing phone sessions.
  const pendingPhone=phone();
  await api(visitor,"/api/account/otp/request","POST",{method:"phone",phone:pendingPhone});
  const archived=await start({WHATSAPP_LOGIN_ENABLED:"false"});
  const archivedVisitor=client(archived);
  const archivedStatus=(await api(archivedVisitor,"/api/account/me")).result;
  assert.equal(archivedStatus.whatsappLoginEnabled,false);
  assert.equal(archivedStatus.defaultMethod,"email");
  assert.equal(archivedStatus.phoneLoginAvailable,false);
  assert.equal(archivedStatus.devFixedOtp,false);
  await api(archivedVisitor,"/api/account/otp/request","POST",{method:"phone",phone:pendingPhone},503);
  await api(archivedVisitor,"/api/account/otp/verify","POST",{method:"phone",phone:pendingPhone,code:"000000"},503);
  const preserved={...reLogin,server:archived};
  assert.equal((await api(preserved,"/api/account/me")).result.id,workerMe.id);
  await api(preserved,`/api/account/ads/${workerAd}`);
  await api(preserved,"/api/account/otp/request","POST",{method:"phone",phone:pendingPhone,link:true},503);
  const phoneOnly={...phoneVisitor,server:archived};
  assert.equal((await api(phoneOnly,"/api/account/me")).result.phone,contact);
  const archivedEmail=client(archived);
  await login(archivedEmail,"email",email("email-only"));
  const archivedAd=(await api(archivedEmail,"/api/ads","POST",adInput("seeking",phone()),201)).result;
  assert.ok(archivedAd.id,"Email-only workers still publish with a separate WhatsApp contact.");

  // Every worker category supports a manual title without becoming "Other".
  for(const {key:category,titles} of CATEGORIES.filter(category=>category.titles)){
    assert.equal(new Set(titles).size,titles.length,"Never duplicate existing presets.");
    for(const title of titles)assert.ok(STRINGS.ar.jobs[title],`Arabic label required: ${title}`);
    const custom={...adInput("seeking",phone()),category,job_title:"Food prep supervisor",job_title_custom:true};
    const created=(await api(archivedEmail,"/api/ads","POST",custom,201)).result;
    let saved=(await api(archivedEmail,`/api/account/ads/${created.id}`)).result.ad;
    assert.equal(saved.category,category);assert.equal(saved.job_title,"Food prep supervisor");assert.equal(saved.job_title_custom,true);
    const publicAd=(await api(archivedVisitor,"/api/ads")).result.find(ad=>ad.id===created.id);
    assert.equal(publicAd.job_title_custom,true);assert.equal(publicAd.category,category);
    assert.ok(!publicAd.whatsapp,"Manual titles must not bypass worker contact privacy.");
    for(const lang of ["en","ar"]){
      const response=await fetch(`${archived.origin}/a/${created.id}?lang=${lang}`);
      assert.equal(response.status,200);assert.match(await response.text(),/<h1[^>]*>Food prep supervisor<\/h1>/);
    }
    const edited={...custom,job_title:"Cook"};
    const updated=(await api(archivedEmail,`/api/ads/${created.id}`,"PUT",edited)).result;
    assert.equal(updated.id,created.id,"Editing keeps the same ad/link.");
    saved=(await api(archivedEmail,`/api/account/ads/${created.id}`)).result.ad;
    assert.equal(saved.job_title_custom,true);assert.equal(saved.category,category);
    assert.equal(displayJobTitle(saved,STRINGS.ar.jobs),"Cook","A manual title must not be translated even when it matches a preset.");
    assert.match(await (await fetch(`${archived.origin}/a/${created.id}?lang=ar`)).text(),/<h1[^>]*>Cook<\/h1>/);
    const invalid=await api(archivedEmail,`/api/ads/${created.id}`,"PUT",{...edited,job_title:"A"},400);
    assert.equal(invalid.result.field,"job_other");
    await api(archivedEmail,`/api/ads/${created.id}`,"PUT",{...edited,job_title:"Delivery driver"},400);
    await api(archivedEmail,`/api/ads/${created.id}`,"PUT",{...edited,job_title:"Civil ID 12345678"},400);
    await api(archivedEmail,`/api/ads/${created.id}`,"PUT",{...edited,job_title:"x".repeat(41)},400);
    await api(archivedEmail,`/api/ads/${created.id}`,"PUT",{...edited,job_title_custom:"true"},400);
    await api(archivedEmail,`/api/ads/${created.id}`,"PUT",{...edited,category:"not-a-category"},400);
    await api(stranger,`/api/ads/${created.id}`,"PUT",edited,404);
    const preset={...custom,job_title:titles.at(-1),job_title_custom:false};
    await api(archivedEmail,`/api/ads/${created.id}`,"PUT",preset);
    assert.equal((await api(archivedEmail,`/api/account/ads/${created.id}`)).result.ad.job_title_custom,false);
    await api(archivedEmail,`/api/account/ads/${created.id}/remove`,"DELETE",{});
  }

  await api(visitor,"/api/admin/ads","GET",undefined,401);
  await api(stranger,"/api/admin/ads","GET",undefined,403);
  await login(admin,"email",adminEmail);
  assert.equal((await api(admin,"/api/account/me")).result.isAdmin,true);
  const reportPath=`/api/ads/${jobId}/report`;
  await api(visitor,reportPath,"POST",{},201); await api(visitor,reportPath,"POST",{},201);
  assert.equal((await pool.query("select count(*)::int as n from reports where ad_id=$1",[jobId])).rows[0].n,1);
  await api(client(dev),reportPath,"POST",{},201); await api(client(dev),reportPath,"POST",{},201);
  assert.equal((await api(visitor,"/api/ads")).result.some(ad=>ad.id===jobId),false);
  const moderation=(await api(admin,"/api/admin/ads")).result.ads.find(ad=>ad.id===jobId);
  assert.equal(moderation.hidden,true); assert.equal(moderation.report_count,3);
  await api(stranger,`/api/admin/ads/${jobId}`,"PATCH",{action:"restore"},403);
  await api(admin,`/api/admin/ads/${jobId}`,"PATCH",{action:"restore"});
  assert.equal((await api(visitor,"/api/ads")).result.some(ad=>ad.id===jobId),true);
  await api(admin,`/api/admin/ads/${jobId}`,"PATCH",{action:"hide"});
  await api(employer,`/api/employer/ads/${jobId}/renew`,"POST",{},404);
  await api(admin,`/api/admin/ads/${jobId}`,"PATCH",{action:"restore"});
  const block=(await api(admin,"/api/admin/blocks","POST",{type:"email",value:employerMe.email})).result.block;
  await api(employer,"/api/ads","POST",hiringInput,403);
  await api(employer,`/api/ads/${jobId}`,"PUT",hiringInput,403);
  await api(employer,`/api/account/ads/${jobId}/renew`,"POST",{},403);
  await api(admin,`/api/admin/blocks/${block.id}`,"DELETE");
  const phoneBlock=(await api(admin,"/api/admin/blocks","POST",{type:"phone",value:employerPhone})).result.block;
  await api(employer,"/api/ads","POST",hiringInput,403);
  await api(admin,`/api/admin/blocks/${phoneBlock.id}`,"DELETE");
  const unverifiedAdmin=client(dev); await login(unverifiedAdmin,"email",email("unverified-admin"));
  await api(unverifiedAdmin,"/api/account/business","PUT",{name:"Not Admin",area:"Salmiya",about:"Verification boundary fixture.",whatsapp:adminPhone});
  assert.equal((await api(unverifiedAdmin,"/api/account/me")).result.isAdmin,false);
  await api(unverifiedAdmin,"/api/admin/ads","GET",undefined,403);
  const verifiedPhoneAdmin=client(dev);
  assert.equal((await login(verifiedPhoneAdmin,"phone",adminPhone)).isAdmin,true);

  for(const {code:language} of LANGS) {
    for(const path of ["/","/privacy",`/a/${jobId}`,`/b/${profile.slug}`,"/missing-launch-page"]) {
      const response=await globalThis.fetch(`${dev.origin}${path}?lang=${language}`);
      assert.equal(response.status,path.includes("missing")?404:200); assertHeaders(response);
      const html=await response.text();
      assert.ok(html.includes(`lang="${language}"`)); assert.ok(html.includes(BRAND_STYLESHEET));
      assert.match(html,/<meta name="twitter:description"/); assert.match(html,/<link rel="canonical" href="https:\/\/servekuwait.com\//);
      assert.ok(html.includes(`/privacy?lang=${language}`),`${path} ${language}: server HTML must link localized privacy terms`);
      if(["ar","ur"].includes(language)) assert.ok(html.includes("readex-pro-arabic-600-normal.woff2"));
      if(path===`/a/${jobId}`) {
        const nonce=response.headers.get("content-security-policy").match(/'nonce-([^']+)'/)[1];
        assert.ok(html.includes(`nonce="${nonce}"`));
      }
    }
  }
  const map=await globalThis.fetch(`${dev.origin}/sitemap.xml`).then(r=>r.text());
  assert.ok(map.includes(jobId)&&map.includes(profile.slug)&&!map.includes(workerAd)&&!map.includes("sample-"));
  assert.match(await globalThis.fetch(`${dev.origin}/robots.txt`).then(r=>r.text()),/Sitemap: https:\/\/servekuwait.com\/sitemap.xml/);
  assert.match((await globalThis.fetch(`${dev.origin}/fonts/readex-pro-latin-400-normal.woff2`)).headers.get("cache-control"),/immutable/);
  assert.match((await globalThis.fetch(`${dev.origin}${BRAND_STYLESHEET}`)).headers.get("cache-control"),/immutable/);
  for(const path of ["/api/account/me","/api/ads","/missing-launch-page"]) assertHeaders(await globalThis.fetch(`${dev.origin}${path}`));
  await api(admin,`/api/admin/ads/${jobId}`,"DELETE");
  assert.equal((await globalThis.fetch(`${dev.origin}/a/${jobId}`)).status,404);

  // Per-email minute/hour, combined per-IP, expiry and maximum wrong attempts.
  const limitedEmail=email("limits"), limited=client(dev);
  await api(limited,"/api/account/otp/request","POST",{method:"email",email:limitedEmail});
  assert.ok((await api(limited,"/api/account/otp/request","POST",{method:"email",email:limitedEmail},429)).result.retryAfterSeconds>0);
  for(let i=1;i<5;i++) { await ageSends("email",limitedEmail); await api(limited,"/api/account/otp/request","POST",{method:"email",email:limitedEmail}); }
  await ageSends("email",limitedEmail);
  await api(limited,"/api/account/otp/request","POST",{method:"email",email:limitedEmail},429);
  const exhausted=client(dev), exhaustedEmail=email("attempts");
  await api(exhausted,"/api/account/otp/request","POST",{method:"email",email:exhaustedEmail});
  for(let i=0;i<5;i++) assert.equal((await api(exhausted,"/api/account/otp/verify","POST",{method:"email",email:exhaustedEmail,code:"111111"},400)).result.attemptsRemaining,4-i);
  await api(exhausted,"/api/account/otp/verify","POST",{method:"email",email:exhaustedEmail,code:"000000"},410);
  const expiredEmail=email("expired"), expired=client(dev);
  await api(expired,"/api/account/otp/request","POST",{method:"email",email:expiredEmail});
  await pool.query("update employer_otp_challenges set expires_at=now()-interval '1 second' where email=$1",[expiredEmail]);
  await api(expired,"/api/account/otp/verify","POST",{method:"email",email:expiredEmail,code:"000000"},410);
  const ipLimited=client(dev);
  for(let i=0;i<20;i++) {
    const method=i%2?"email":"phone",value=method==="email"?email(`ip-${i}`):phone();
    await api(ipLimited,"/api/account/otp/request","POST",{method,[method]:value});
  }
  await api(ipLimited,"/api/account/otp/request","POST",{method:"email",email:email("ip-final")},429);
  await pool.query("update employer_sessions set expires_at=now()-interval '1 second' where account_id=$1",[workerMe.id]);
  assert.equal((await api(worker,"/api/account/me")).result.authenticated,false);
  const cleaned=await cleanupExpiredAuth(pool); assert.ok(cleaned.sessions>=1);
  assert.equal((await pool.query("select count(*)::int as n from employer_otp_challenges where email=$1",[expiredEmail])).rows[0].n,0);
  let scheduled, intervalValue, cleared=false;
  const oldSet=globalThis.setInterval,oldClear=globalThis.clearInterval;
  const fakePool={async connect(){return{async query(sql){return sql.includes("pg_try")?{rows:[{acquired:false}]}:{rows:[]};},release(){}};}};
  try {
    globalThis.setInterval=(callback,ms)=>{scheduled=callback;intervalValue=ms;return{unref(){}};};
    globalThis.clearInterval=()=>{cleared=true;};
    const stop=startCleanup(fakePool); assert.equal(intervalValue,3_600_000); await scheduled(); stop(); assert.equal(cleared,true);
  } finally {globalThis.setInterval=oldSet;globalThis.clearInterval=oldClear;}
  await api(employer,"/api/account","DELETE",{confirm:false},400);
  await api(employer,"/api/account","DELETE",{confirm:true});
  assert.ok((await pool.query("select count(*)::int as n from employer_otp_send_events where phone_hash=$1",
    [keyedHash(employerMe.email,"otp-email")])).rows[0].n>0,"Deleting an account must not reset paid-message rate limits.");
  assert.equal((await api(employer,"/api/account/me")).result.authenticated,false);
  assert.equal((await globalThis.fetch(`${dev.origin}/b/${profile.slug}`)).status,404);
  assert.equal((await pool.query("select count(*)::int as n from accounts where id=$1",[employerMe.id])).rows[0].n,0);

  // Real-code delivery through mocks, never the actual providers.
  const lowercase=await start({resend_api_key:"mock-lowercase-key",EMAIL_FROM:"login@example.invalid"},true);
  const lowercaseVisitor=client(lowercase),lowercaseEmail=email("lowercase-key");
  const lowercaseStatus=(await api(lowercaseVisitor,"/api/account/me")).result;
  assert.equal(lowercaseStatus.emailLoginAvailable,true);
  assert.equal(lowercaseStatus.devFixedEmailOtp,false,"A lowercase provider Secret must also disable the email test shortcut.");
  assert.equal(lowercaseStatus.devFixedOtp,true,"WhatsApp test mode stays independent while its token is missing.");
  const lowercaseRequest=await api(lowercaseVisitor,"/api/account/otp/request","POST",{method:"email",email:lowercaseEmail,lang:"en"});
  const lowercaseDelivery=await deliveryFor(lowercase,lowercaseEmail);
  assert.equal(lowercaseDelivery.authorizationKind,"lowercase");
  assert.equal(JSON.stringify(lowercaseRequest.result).includes(lowercaseDelivery.code),false);
  await api(lowercaseVisitor,"/api/account/otp/verify","POST",{method:"email",email:lowercaseEmail,code:"000000"},400);
  await api(lowercaseVisitor,"/api/account/otp/verify","POST",{method:"email",email:lowercaseEmail,code:lowercaseDelivery.code});
  accountIds.add((await api(lowercaseVisitor,"/api/account/me")).result.id);
  assert.ok(lowercase.output.includes("Email code accepted by Resend"));
  assert.ok(!lowercase.output.includes(lowercaseDelivery.code)&&!lowercase.output.includes(lowercaseEmail));
  const delivered=await start({NODE_ENV:"production",RESEND_API_KEY:"mock-api-key",resend_api_key:"ignored-lowercase-key",EMAIL_FROM:"login@example.invalid",WHATSAPP_TOKEN:"mock-token",WHATSAPP_PHONE_NUMBER_ID:"mock-number"},true);
  const actual=client(delivered), actualEmail=email("delivery");
  const prodMe=(await api(actual,"/api/account/me")).result;
  assert.equal(prodMe.devFixedOtp,false); assert.equal(prodMe.devFixedEmailOtp,false); assert.equal(prodMe.defaultMethod,"phone");
  for(const language of ["en","ar","ur","tl"]) {
    const recipient=email(`mail-${language}`);
    await api(actual,"/api/account/otp/request","POST",{method:"email",email:recipient,lang:language});
    const message=await deliveryFor(delivered,recipient);
    assert.equal(message.authorizationKind,"uppercase");
    assert.ok(message?.code&&message.code!=="000000"); assert.ok(message.subject&&message.text.includes("5"));
    if (["ur", "tl"].includes(language) && !LANGS.some(item => item.code === language)) assert.equal(message.subject, "Your Serve Kuwait code");
    const record=(await pool.query("select code_hash,id from employer_otp_challenges where email=$1 order by created_at desc limit 1",[recipient])).rows[0];
    assert.equal(record.code_hash,keyedHash(`${recipient}:${record.id}:${message.code}`,"otp-code"));
    await api(actual,"/api/account/otp/verify","POST",{method:"email",email:recipient,code:"000000"},400);
    await api(actual,"/api/account/otp/verify","POST",{method:"email",email:recipient,code:message.code});
    accountIds.add((await api(actual,"/api/account/me")).result.id);
    assert.ok(!delivered.output.includes(message.code)&&!delivered.output.includes(recipient));
  }
  const actualPhone=phone();
  await api(actual,"/api/account/otp/request","POST",{phone:actualPhone});
  const wa=await deliveryFor(delivered,actualPhone);
  assert.equal(wa.messageType,"template"); assert.equal(wa.template.name,"serve_login"); assert.equal(wa.template.components[1].sub_type,"url");
  assert.equal(wa.template.components[1].parameters[0].text,wa.code);
  await api(actual,"/api/account/otp/verify","POST",{phone:actualPhone,code:wa.code});
  accountIds.add((await api(actual,"/api/account/me")).result.id);
  assertHeaders(await globalThis.fetch(`${delivered.origin}/missing`),true);
  await new Promise(resolve=>delivered.child.send({type:"fail-next",method:"email"},resolve));
  await api(actual,"/api/account/otp/request","POST",{method:"email",email:actualEmail},503);
  const failed=await deliveryFor(delivered,actualEmail);
  await api(actual,"/api/account/otp/verify","POST",{method:"email",email:actualEmail,code:failed.code},410);
  const unavailable=await start({NODE_ENV:"production",REPLIT_DEPLOYMENT:"1",SAMPLE_DATA:"on"});
  const productionVisitor=client(unavailable);
  assert.equal((await api(productionVisitor,"/api/account/me")).result.emailLoginAvailable,false);
  await api(productionVisitor,"/api/account/otp/request","POST",{method:"email",email:email("unavailable")},503);
  await api(productionVisitor,"/api/account/otp/verify","POST",{method:"email",email:email("production-fixed"),code:"000000"},400);
   assert.equal((await api(productionVisitor,"/api/ads")).result.filter(ad=>ad.is_sample&&ad.kind==="hiring").length,0);
   assert.equal((await api(productionVisitor,"/api/ads")).result.some(ad=>ad.is_sample&&ad.kind==="seeking"),false);
  for(const server of children) assert.ok(!/Request failed|Account request failed/.test(server.output),"No unexpected server errors should be logged.");
  console.log("PASS launch: email/Meta mocked delivery, dev/production guards, identity linking, account ownership, posting/edit/renew/remove, contact privacy, admin moderation/blocks, distinct reports, expiry/cleanup, deletion, CSRF/security/cache, enabled-language public pages and SEO.");
} finally {
  for(const server of children) if(server.child.exitCode===null) {
    server.child.kill("SIGTERM");
    await Promise.race([new Promise(resolve=>server.child.once("exit",resolve)),delay(2000)]);
    if(server.child.exitCode===null) server.child.kill("SIGKILL");
  }
  const phones=identities.filter(item=>item.method==="phone").map(item=>item.value);
  const emails=identities.filter(item=>item.method==="email").map(item=>item.value);
  await pool.query("delete from accounts where id=any($1::uuid[]) or phone=any($2::text[]) or email=any($3::text[])",[[...accountIds],phones,emails]);
  await pool.query("delete from employer_otp_challenges where phone=any($1::text[]) or email=any($2::text[])",[phones,emails]);
  await pool.query("delete from employer_otp_send_events where phone_hash=any($1::text[]) or ip_hash=any($2::text[])",
    [identities.map(item=>keyedHash(item.value,`otp-${item.method}`)),[...ipHashes]]);
  await pool.query("delete from blocked_identities where identity_hash=any($1::text[])",[identities.map(item=>keyedHash(item.value,"blocked-identity"))]);
  await pool.end();
}
