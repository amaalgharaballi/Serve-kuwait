import assert from "node:assert/strict";
import { createHmac, randomInt, randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { spawn } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import pg from "pg";
import { backfillBilingualText } from "../server/bilingual-backfill.js";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { EMPLOYER_STRINGS } from "../public/employer-i18n.js";
import { STRINGS } from "../public/i18n.js";
import { PHONE_COUNTRIES, isValidInternationalPhone, normalizePhoneInput } from "../public/phone.js";
import { createTestFetch } from "./test-http.mjs";
const fetch = createTestFetch();

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const expectedOid = process.env.REPLIT_DEV_DATABASE_OID;
if (!/^\d+$/.test(expectedOid || "")) {
  throw new Error("Set REPLIT_DEV_DATABASE_OID to the confirmed Replit development database OID.");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const marker = `API flow test ${randomUUID()}`;
const created = [];
const employerPhones = new Set();

const hash = (value, purpose) => createHmac("sha256", process.env.SESSION_SECRET)
  .update(`${purpose}:${value}`).digest("hex");

function requestWithHost(port, path, host, cookie) {
  return new Promise((resolvePromise, reject) => {
    const request = httpRequest({
      hostname: "127.0.0.1",
      port,
      path,
      headers: { host, ...(cookie ? { cookie } : {}) }
    }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", chunk => { body += chunk; });
      response.on("end", () => resolvePromise({ status: response.statusCode, body }));
    });
    request.once("error", reject);
    request.end();
  });
}

async function unusedPort() {
  const server = createNetServer();
  await new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  const port = server.address().port;
  await new Promise((resolvePromise, reject) => server.close(error => error ? reject(error) : resolvePromise()));
  return port;
}

async function waitFor(url, child) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error("The test application exited before becoming ready.");
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await delay(100);
  }
  throw new Error("The test application did not become ready.");
}

async function postAd(origin, kind, { cookie, expectedStatus = 201 } = {}) {
  const phone = kind === "seeking"
    ? `91${9}${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`
    : `965${["4", "5", "6", "9"][randomInt(0, 4)]}${String(randomInt(0, 10_000_000)).padStart(7, "0")}`;
  const description = `${marker} describes a suitable Kuwait service job.`;
  if (kind === "seeking" && expectedStatus === 201 && !cookie) {
    employerPhones.add(phone);
    const send = await postJson(origin, "/api/account/otp/request", { phone }, { "x-forwarded-for": "198.51.100.190" });
    assert.equal(send.status, 200);
    const login = await postJson(origin, "/api/account/otp/verify", { phone, code: "000000" });
    assert.equal(login.status, 200);
    cookie = (login.headers.get("set-cookie") || "").split(";")[0];
  }
  const body = {
    kind,
    lang: "en",
    category: kind === "hiring" ? "cafe" : "cleaning",
    job_title: kind === "hiring" ? "Barista" : "Cleaner (commercial)",
    area: "Salmiya",
    salary: 200,
    benefits: kind === "hiring" ? ["food"] : [],
    can_transfer: kind === "seeking" ? "ready" : null,
    residency_title: null,
    description,
    poster_name: "Serve Kuwait Test",
    whatsapp: phone,
    age: kind === "seeking" ? 30 : null,
    is_business: kind === "hiring",
    no_fees: kind === "hiring",
    in_kuwait: kind === "seeking"
  };
  if (kind === "hiring" && cookie) {
    delete body.area;
    delete body.poster_name;
    delete body.whatsapp;
  }
  const headers = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  const response = await fetch(`${origin}/api/ads`, {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });
  assert.equal(response.status, expectedStatus, `The ${kind} test ad should return ${expectedStatus}.`);
  const result = await response.json();
  if (!response.ok) return result;
  created.push({ id: result.id, cookie, description, phone });
  assert.equal(result.status, "live");
  assert.deepEqual(Object.keys(result).sort(), ["id", "status"]);
  return { ...result, phone, cookie, input: body };
}

async function postJson(origin, path, body, headers = {}) {
  return fetch(`${origin}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body)
  });
}

async function main() {
  const localeKeys = Object.keys(EMPLOYER_STRINGS.en).sort();
  for (const locale of ["ar", "ur", "tl"]) {
    assert.deepEqual(Object.keys(EMPLOYER_STRINGS[locale]).sort(), localeKeys, `${locale} employer copy must stay complete.`);
  }
  const adLocaleKeys = Object.keys(STRINGS.en).sort();
  for (const locale of ["ar", "ur", "tl"]) {
    assert.deepEqual(Object.keys(STRINGS[locale]).sort(), adLocaleKeys, `${locale} ad-form copy must stay complete.`);
  }
  for (const country of PHONE_COUNTRIES) {
    assert.equal(isValidInternationalPhone(`${country.dialCode}${"1".repeat(country.length)}`), true, `${country.iso} number should match its configured length.`);
    assert.equal(isValidInternationalPhone(`${country.dialCode}${"1".repeat(country.length - 1)}`), false, `${country.iso} number should reject the wrong length.`);
  }
  assert.deepEqual(normalizePhoneInput("+91 09876 543210"), {
    country: PHONE_COUNTRIES.find(country => country.iso === "IN"),
    dialCode: "91",
    nationalNumber: "9876543210"
  });
  const target = await pool.query(
    "select (select oid::text from pg_database where datname = current_database()) as oid"
  );
  if (target.rows[0]?.oid !== expectedOid) {
    throw new Error("DATABASE_URL does not point to the confirmed Replit development database.");
  }
  const port = await unusedPort();
  const origin = `http://127.0.0.1:${port}`;
  let productionChild;
  const configChildren = [];
  let fixedOtpActive = false;
  const startConfigServer = async overrides => {
    const configPort = await unusedPort();
    const configOrigin = `http://127.0.0.1:${configPort}`;
    const configChild = spawn(process.execPath, ["server/index.js"], {
      cwd: root,
      env: {
        ...process.env,
        PORT: String(configPort),
        NODE_ENV: "development",
        REPLIT_DEPLOYMENT: "",
        SAMPLE_DATA: "off",
        WHATSAPP_LOGIN_ENABLED: "true", WHATSAPP_TOKEN: "",
        WHATSAPP_PHONE_NUMBER_ID: "",
        RESEND_API_KEY: "", resend_api_key: "", EMAIL_FROM: "",
        ...overrides
      },
      stdio: "ignore"
    });
    configChildren.push(configChild);
    await waitFor(`${configOrigin}/health`, configChild);
    return configOrigin;
  };
  const stopConfigChildren = async () => {
    for (const configChild of configChildren) {
      if (configChild.exitCode !== null) continue;
      configChild.kill("SIGTERM");
      await Promise.race([
        new Promise(resolvePromise => configChild.once("exit", resolvePromise)),
        delay(2_000)
      ]);
      if (configChild.exitCode === null) configChild.kill("SIGKILL");
    }
  };
  const devEnv = { ...process.env };
  delete devEnv.DEV_FIXED_OTP;
  const child = spawn(process.execPath, ["server/index.js"], {
    cwd: root,
    env: {
      ...devEnv,
      PORT: String(port),
      NODE_ENV: "development",
      REPLIT_DEPLOYMENT: "",
      SAMPLE_DATA: "on",
      WHATSAPP_LOGIN_ENABLED: "true", WHATSAPP_TOKEN: "",
      WHATSAPP_PHONE_NUMBER_ID: "",
      WHATSAPP_OTP_TEMPLATE: "",
      WHATSAPP_OTP_LANG: "",
      RESEND_API_KEY: "", resend_api_key: "", EMAIL_FROM: "",
      DEV_FIXED_OTP: ""
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk.toString(); });
  child.stderr.on("data", chunk => { output += chunk.toString(); });
  const phoneHashes = new Set();
  const requestIpHashes = new Set();
  const codeLogs = () => [...output.matchAll(/Development employer login OTP: (\d{6})/g)].map(match => match[1]);
  const requestOtp = async (phone, ip, expectedStatus = 200) => {
    employerPhones.add(phone);
    phoneHashes.add(hash(phone, "otp-phone"));
    requestIpHashes.add(hash(ip, "otp-ip"));
    const previousLogCount = codeLogs().length;
    const response = await postJson(origin, "/api/account/otp/request", { phone }, { "x-forwarded-for": ip });
    const data = await response.json();
    assert.equal(response.status, expectedStatus, `OTP request should return ${expectedStatus}.`);
    assert.equal(Object.hasOwn(data, "code"), false, "The OTP must never be returned to the browser.");
    if (response.ok) {
      if (fixedOtpActive) return { response, data, code: "000000" };
      const deadline = Date.now() + 5_000;
      while (codeLogs().length <= previousLogCount && Date.now() < deadline) await delay(20);
      assert.ok(codeLogs().length > previousLogCount, "Development OTP should be written to the server console.");
      return { response, data, code: codeLogs().at(-1) };
    }
    return { response, data };
  };
  try {
    await waitFor(`${origin}/health`, child);
    const devEmployerStatus = await fetch(`${origin}/api/account/me`).then(response => response.json());
    assert.equal(devEmployerStatus.devFixedOtp, true, "Fixed OTP should default on in development without WhatsApp.");
    fixedOtpActive = devEmployerStatus.devFixedOtp;
    const phone = () => `965${["4", "5", "6", "9"][randomInt(0, 4)]}${String(randomInt(0, 10_000_000)).padStart(7, "0")}`;
    const firstIp = "198.51.100.10";
    const invalidCountryNumber = await postJson(origin, "/api/account/otp/request", { phone: "9112345678" });
    assert.equal(invalidCountryNumber.status, 400, "The server should reject an India number with the wrong national length.");
    const invalidCountryData = await invalidCountryNumber.json();
    assert.equal(invalidCountryData.error, "phone_invalid");
    assert.equal(invalidCountryData.field, "phone");

    await postAd(origin, "hiring", { expectedStatus: 401 });
    await postAd(origin, "seeking", { expectedStatus: 401 });
    const anonymousHiring = await fetch(`${origin}/api/ads`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "hiring" }) });
    assert.equal(anonymousHiring.status, 401, "Anonymous users must not post hiring ads.");

    const ratePhone = phone();
    await requestOtp(ratePhone, firstIp);
    assert.equal(codeLogs().length, 0, "The fixed development code should not be printed to server logs.");
    const oneMinuteLimit = await requestOtp(ratePhone, firstIp, 429);
    assert.ok(oneMinuteLimit.data.retryAfterSeconds > 0);
    for (let i = 1; i < 5; i++) {
      await pool.query(
        "update employer_otp_send_events set created_at = now() - interval '61 seconds' where phone_hash = $1",
        [hash(ratePhone, "otp-phone")]
      );
      await requestOtp(ratePhone, `198.51.100.${10 + i}`);
    }
    await pool.query(
      "update employer_otp_send_events set created_at = now() - interval '61 seconds' where phone_hash = $1",
      [hash(ratePhone, "otp-phone")]
    );
    const phoneHourLimit = await requestOtp(ratePhone, "198.51.100.20", 429);
    assert.ok(phoneHourLimit.data.retryAfterSeconds > 0);

    const ipLimit = "198.51.100.99";
    for (let i = 0; i < 20; i++) await requestOtp(`965${String(10_000_000 + i)}`, ipLimit);
    const ipHourLimit = await requestOtp(phone(), ipLimit, 429);
    assert.ok(ipHourLimit.data.retryAfterSeconds > 0);

    const badLoginPhone = phone();
    const badOtp = await requestOtp(badLoginPhone, "198.51.100.31");
    const storedOtp = await pool.query(
      "select code_hash from employer_otp_challenges where phone = $1 order by created_at desc limit 1",
      [badLoginPhone]
    );
    assert.match(storedOtp.rows[0]?.code_hash || "", /^[a-f0-9]{64}$/i);
    assert.notEqual(storedOtp.rows[0]?.code_hash, badOtp.code, "OTP storage must contain only a hash.");
    const wrongCode = badOtp.code === "000000" ? "000001" : "000000";
    for (let attempt = 1; attempt <= 5; attempt++) {
      const result = await postJson(origin, "/api/account/otp/verify", { phone: badLoginPhone, code: wrongCode });
      assert.equal(result.status, 400, "Wrong OTP attempts should be rejected.");
      const data = await result.json();
      assert.equal(data.error, "otp_invalid");
      assert.equal(data.field, "code");
      assert.equal(data.attemptsRemaining, 5 - attempt);
    }
    const usedOtp = await postJson(origin, "/api/account/otp/verify", { phone: badLoginPhone, code: badOtp.code });
    assert.equal(usedOtp.status, 410, "The challenge must be void after five wrong attempts.");
    employerPhones.add(badLoginPhone);

    const expiredPhone = phone();
    const expiredOtp = await requestOtp(expiredPhone, "198.51.100.30");
    await pool.query(
      "update employer_otp_challenges set expires_at = now() - interval '1 second' where phone = $1",
      [expiredPhone]
    );
    const expiredResponse = await postJson(origin, "/api/account/otp/verify", {
      phone: expiredPhone, code: expiredOtp.code
    });
    assert.equal(expiredResponse.status, 410, "OTP challenges must expire after five minutes.");

    const employerPhone = `91${9}${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
    const loginOtp = await requestOtp(employerPhone, "198.51.100.32");
    const loginResponse = await postJson(origin, "/api/account/otp/verify", {
      phone: employerPhone, code: loginOtp.code
    });
    assert.equal(loginResponse.status, 200);
    const loginData = await loginResponse.json();
    assert.equal(loginData.authenticated, true);
    assert.equal(loginData.business, null);
    for (const key of ["code","otp","code_hash","token","token_hash"]) {
      assert.equal(Object.hasOwn(loginData,key),false,"The login response must not expose code or session secrets.");
    }
    const setCookie = loginResponse.headers.get("set-cookie") || "";
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Secure/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Max-Age=2592000/);
    const cookie = setCookie.split(";")[0];

    const me = await fetch(`${origin}/api/account/me`, { headers: { cookie } }).then(response => response.json());
    assert.equal(me.authenticated, true);
    assert.equal(me.phone, employerPhone);
    const beforeProfile = await fetch(`${origin}/api/employer/ads`, { headers: { cookie } });
    assert.equal(beforeProfile.status, 409, "Employers must create a profile before posting or managing jobs.");
    await postAd(origin, "hiring", { cookie, expectedStatus: 409 });

    const profileResponse = await fetch(`${origin}/api/account/business`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        name: marker.padEnd(75, "x"),
        area: "Salmiya",
        about: `${marker} local business profile`,
        instagram: "@serve.test"
      })
    });
    assert.equal(profileResponse.status, 200);
    const profile = (await profileResponse.json()).business;
    assert.equal(profile.phone, employerPhone);
    assert.equal(profile.plan, "free");
    assert.match(profile.slug, /^api-flow-test-/);
    assert.equal(profile.instagram, "serve.test");

    const invalidProfileResponse = await fetch(`${origin}/api/account/business`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ name: "", area: "Salmiya", about: `${marker} still valid`, instagram: "" })
    });
    assert.equal(invalidProfileResponse.status, 400);
    assert.deepEqual(await invalidProfileResponse.json(), { error: "business_invalid", field: "name" });

    const validEmployerAd = {
      kind: "hiring", lang: "en", category: "cafe", job_title: "Barista",
      salary: 200, benefits: [], description: `${marker} hiring an experienced barista.`,
      age: null, can_transfer: null, residency_title: null, is_business: true, no_fees: true
    };
    const missingCategory = await postJson(origin, "/api/ads", { ...validEmployerAd, category: "", job_title: "" }, { cookie });
    assert.equal(missingCategory.status, 400);
    assert.deepEqual(await missingCategory.json(), { error: "eCategory", field: "category" });
    const missingJobTitle = await postJson(origin, "/api/ads", { ...validEmployerAd, job_title: "" }, { cookie });
    assert.equal(missingJobTitle.status, 400);
    assert.deepEqual(await missingJobTitle.json(), { error: "eJobTitle", field: "job_title" });
    const missingDetails = await postJson(origin, "/api/ads", { ...validEmployerAd, description: "short" }, { cookie });
    assert.equal(missingDetails.status, 400);
    assert.deepEqual(await missingDetails.json(), { error: "eDetails", field: "description" });
    const missingFeeCheck = await postJson(origin, "/api/ads", { ...validEmployerAd, no_fees: false }, { cookie });
    assert.equal(missingFeeCheck.status, 400);
    assert.deepEqual(await missingFeeCheck.json(), { error: "eNoFeesCheck", field: "no_fees" });
    const invalidSalary = await postJson(origin, "/api/ads", { ...validEmployerAd, salary: 200.5 }, { cookie });
    assert.equal(invalidSalary.status, 400);
    assert.deepEqual(await invalidSalary.json(), { error: "eSalary", field: "salary" });

    const hiring = await postAd(origin, "hiring", { cookie });
    assert.ok(hiring.id, "An employer with a profile should publish a job without resending the hidden business fields.");
    const seeking = await postAd(origin, "seeking");

    const simpleWorker = {
      kind: "seeking", lang: "en", category: "cafe", job_title: "Barista",
      poster_name: "Worker Flow Test", whatsapp: seeking.phone, in_kuwait: true,
      experience_band: "3-5", languages_spoken: ["en", "ar", "en"]
    };
    for (const [patch, error, field] of [
      [{ experience_band: "20" }, "eExperience", "experience_band"],
      [{ languages_spoken: ["<script>"] }, "eLanguages", "languages_spoken"],
      [{ languages_spoken: "en" }, "eLanguages", "languages_spoken"],
      [{ age: 17 }, "eAge", "age"],
      [{ description: "a".repeat(801) }, "eDetails", "description"],
      [{ in_kuwait: false }, "eInKuwait", "in_kuwait"],
      [{ description: "Please provide your 123456789012 civil ID" }, "eId", "description"]
    ]) {
      const response = await postJson(origin, "/api/ads", { ...simpleWorker, ...patch }, { cookie: seeking.cookie });
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error, field });
    }
    const simplePost = await postJson(origin, "/api/ads", simpleWorker, { cookie: seeking.cookie });
    assert.equal(simplePost.status, 201, "Worker posting must not require hidden age, area or note fields.");
    const simpleId = (await simplePost.json()).id;
    created.push({ id: simpleId, cookie: seeking.cookie, phone: seeking.phone });
    const simpleOwned = await fetch(`${origin}/api/account/ads/${simpleId}`, { headers: { cookie: seeking.cookie } }).then(r => r.json());
    assert.equal(simpleOwned.ad.description, "");
    assert.equal(simpleOwned.ad.area, "");
    assert.equal(simpleOwned.ad.age, null);
    assert.equal(simpleOwned.ad.can_transfer, "unknown");
    assert.equal(simpleOwned.ad.experience_band, "3-5");
    assert.deepEqual(simpleOwned.ad.languages_spoken, ["en", "ar"]);
    assert.equal(simpleOwned.ad.whatsapp_opt_in,false);
    assert.equal(simpleOwned.ad.whatsapp_opt_in_at,null);
    const consentEdit=async patch=>{
      const response=await fetch(`${origin}/api/ads/${simpleId}`,{method:"PUT",headers:{cookie:seeking.cookie,"content-type":"application/json"},
        body:JSON.stringify({...simpleWorker,...patch})});
      assert.equal(response.status,200);
      return (await fetch(`${origin}/api/account/ads/${simpleId}`,{headers:{cookie:seeking.cookie}}).then(r=>r.json())).ad;
    };
    const optedIn=await consentEdit({whatsapp_opt_in:true,whatsapp_opt_in_at:"1970-01-01T00:00:00Z"});
    assert.equal(optedIn.whatsapp_opt_in,true);
    assert.ok(Date.now()-new Date(optedIn.whatsapp_opt_in_at).getTime()<60000,"Opt-in time is server-generated.");
    const preserved=await consentEdit({});
    assert.equal(preserved.whatsapp_opt_in_at,optedIn.whatsapp_opt_in_at,"Older clients must not erase consent during unrelated edits.");
    const withdrawn=await consentEdit({whatsapp_opt_in:false});
    assert.equal(withdrawn.whatsapp_opt_in,false);assert.equal(withdrawn.whatsapp_opt_in_at,null);
    const publicConsent=(await fetch(`${origin}/api/ads`).then(r=>r.json())).find(ad=>ad.id===simpleId);
    assert.equal(Object.hasOwn(publicConsent,"whatsapp_opt_in"),false);
    assert.equal(Object.hasOwn(publicConsent,"whatsapp_opt_in_at"),false);
    const simplePage = await requestWithHost(port, `/a/${simpleId}?lang=ar`, "servekuwait.com");
    assert.match(simplePage.body, /خبرة 3–5 سنوات/);
    assert.match(simplePage.body, /إنجليزي، عربي/);
    assert.doesNotMatch(simplePage.body, new RegExp(seeking.phone), "Optional profile facts must not expose worker contact details.");
    const bilingualBody = {
      ...simpleWorker, category:"kitchen",job_title_custom:true,job_title:"Food prep supervisor",
      title_en:"Food prep supervisor",title_ar:"مشرف تحضير طعام",
      description:"Experienced in a busy kitchen.",note_en:"Experienced in a busy kitchen.",note_ar:"لدي خبرة في مطبخ مزدحم."
    };
    const bilingualEdit=await fetch(`${origin}/api/ads/${simpleId}`,{
      method:"PUT",headers:{cookie:seeking.cookie,"content-type":"application/json"},body:JSON.stringify(bilingualBody)
    });
    assert.equal(bilingualEdit.status,200);assert.equal((await bilingualEdit.json()).id,simpleId);
    const bilingualOwned=await fetch(`${origin}/api/account/ads/${simpleId}`,{headers:{cookie:seeking.cookie}}).then(r=>r.json());
    for(const field of ["title_en","title_ar","note_en","note_ar"])assert.equal(bilingualOwned.ad[field],bilingualBody[field]);
    for(const language of ["en","ar"]){
      const page=await requestWithHost(port,`/a/${simpleId}?lang=${language}`,"servekuwait.com");
      assert.ok(page.body.includes(bilingualBody[`title_${language}`]));
      assert.ok(page.body.includes(bilingualBody[`note_${language}`]));
      assert.doesNotMatch(page.body,new RegExp(seeking.phone));
    }
    for(const [field,value,error] of [["title_ar","Driver","eScope"],["note_ar","deposit required","eFees"],["note_ar","x".repeat(801),"eDetails"]]){
      const invalid=await fetch(`${origin}/api/ads/${simpleId}`,{
        method:"PUT",headers:{cookie:seeking.cookie,"content-type":"application/json"},
        body:JSON.stringify({...bilingualBody,[field]:value})
      });
      assert.equal(invalid.status,400);assert.deepEqual(await invalid.json(),{error,field});
    }
    const resetBilingual=await fetch(`${origin}/api/ads/${simpleId}`,{
      method:"PUT",headers:{cookie:seeking.cookie,"content-type":"application/json"},
      body:JSON.stringify({...simpleWorker,title_en:null,title_ar:null,note_en:null,note_ar:null})
    });
    assert.equal(resetBilingual.status,200);
    await pool.query(`update ads set job_title='مشرف تحضير طعام',job_title_custom=true,category='kitchen',
      description='Legacy English note',title_en=null,title_ar=null,note_en=null,note_ar=null where id=$1`,[simpleId]);
    await backfillBilingualText(pool);await backfillBilingualText(pool);
    const migrated=(await pool.query("select title_en,title_ar,note_en,note_ar from ads where id=$1",[simpleId])).rows[0];
    assert.deepEqual(migrated,{title_en:null,title_ar:"مشرف تحضير طعام",note_en:"Legacy English note",note_ar:null});
    const simpleEdit = await fetch(`${origin}/api/ads/${simpleId}`, {
      method: "PUT", headers: { cookie: seeking.cookie, "content-type": "application/json" },
      body: JSON.stringify({ ...simpleWorker, experience_band: null, languages_spoken: [], description: "Ready" })
    });
    assert.equal(simpleEdit.status, 200, "Workers can save short notes and clear optional facts.");
    const simpleSaved = await fetch(`${origin}/api/account/ads/${simpleId}`, { headers: { cookie: seeking.cookie } }).then(r => r.json());
    assert.equal(simpleSaved.ad.description, "Ready");
    assert.equal(simpleSaved.ad.experience_band, null);
    assert.deepEqual(simpleSaved.ad.languages_spoken, []);

    const listings = await fetch(`${origin}/api/ads`).then(response => response.json());
    const publicHiring = listings.find(row => row.id === hiring.id);
    const publicSeeking = listings.find(row => row.id === seeking.id);
    assert.ok(publicHiring, "A live job opening should appear in the public list.");
    assert.ok(publicSeeking, "Worker ads should appear to anonymous visitors.");
    assert.equal(publicSeeking.whatsapp, null, "Anonymous API responses must not include worker contact numbers.");
    const sampleJobs = listings.filter(row => row.is_sample && row.kind === "hiring");
    const sampleWorkers = listings.filter(row => row.is_sample && row.kind === "seeking");
    assert.equal(sampleJobs.length, 0, "Sample job openings have been retired.");
    assert.equal(sampleWorkers.length, 0, "Fictional workers must not appear as unlabelled real people.");
    assert.ok(sampleJobs.every(row => row.whatsapp === null), "Sample jobs must have no contact number.");
    assert.ok(sampleWorkers.every(row => row.whatsapp === null), "Anonymous sample worker responses must hide their fake contact.");
    assert.equal(publicHiring.poster_name, profile.name, "The full employer profile name must replace submitted values, including names longer than 60 characters.");
    assert.equal(publicHiring.area, "Salmiya");
    assert.equal(publicHiring.whatsapp, employerPhone);
    assert.equal(publicHiring.business_slug, profile.slug);
    assert.equal(Object.hasOwn(publicHiring, "delete_token"), false);
    assert.equal(Object.hasOwn(publicHiring, "verify_code"), false);
    const employerListings = await fetch(`${origin}/api/ads`, { headers: { cookie } }).then(response => response.json());
    assert.ok(employerListings.some(row => row.id === seeking.id), "An employer with a business profile can browse worker ads.");
    assert.equal(employerListings.find(row => row.id === seeking.id).whatsapp, seeking.phone, "An employer can receive a worker's full international contact number.");

    const hiringPage = await requestWithHost(port, `/a/${hiring.id}`, "servekuwait.com");
    const hiringHtml = hiringPage.body;
    assert.equal(hiringPage.status, 200);
    assert.match(hiringHtml, /"@type":"JobPosting"/);
    assert.doesNotMatch(hiringHtml, /name="robots" content="noindex"/);
    assert.match(hiringHtml, new RegExp(`/contact/${hiring.id}`));
    assert.match(hiringHtml, new RegExp(`/b/${profile.slug}`));

    const anonymousWorkerPage = await requestWithHost(port, `/a/${seeking.id}`, "servekuwait.com");
    assert.equal(anonymousWorkerPage.status, 200, "Worker ad pages should be visible to anonymous visitors.");
    assert.match(anonymousWorkerPage.body, /Log in to contact/);
    assert.match(anonymousWorkerPage.body, new RegExp(`\\?contact=${seeking.id}`));
    assert.doesNotMatch(anonymousWorkerPage.body, new RegExp(seeking.phone), "Anonymous worker ad pages must not expose the phone number.");
    assert.doesNotMatch(anonymousWorkerPage.body, /wa\.me\//, "Anonymous worker ad pages must not expose a contact link.");
    const anonymousWorkerContact = await fetch(`${origin}/contact/${seeking.id}`, { redirect: "manual" });
    assert.equal(anonymousWorkerContact.status, 303);
    assert.match(anonymousWorkerContact.headers.get("location"), new RegExp(`\\?contact=${seeking.id}`));
    const workerPage = await requestWithHost(port, `/a/${seeking.id}`, "servekuwait.com", cookie);
    const workerHtml = workerPage.body;
    assert.equal(workerPage.status, 200);
    assert.match(workerHtml, /name="robots" content="noindex"/);
    assert.doesNotMatch(workerHtml, /"@type":"JobPosting"/);
    assert.match(workerHtml, new RegExp(`\\+91\\s*${seeking.phone.slice(2)}`));
    assert.match(workerHtml, new RegExp(`/contact/${seeking.id}`));
    const employerWorkerContact = await fetch(`${origin}/contact/${seeking.id}?text=Interested`, {
      redirect: "manual", headers: { cookie }
    });
    assert.equal(employerWorkerContact.status, 302);
    assert.match(employerWorkerContact.headers.get("location"), new RegExp(`wa\\.me/${seeking.phone}`));

    const sampleWorkerPage = await requestWithHost(port, "/a/sample-worker-01", "servekuwait.com");
    assert.equal(sampleWorkerPage.status, 404);
    assert.match(sampleWorkerPage.body, /name="robots" content="noindex"/);
    assert.doesNotMatch(sampleWorkerPage.body, /00000000/, "Anonymous sample worker pages must not expose their fake contact.");
    const sampleJobPage = await requestWithHost(port, "/a/sample-job-01", "servekuwait.com");
    assert.equal(sampleJobPage.status, 404);
    assert.doesNotMatch(sampleJobPage.body, /wa\.me\/|00000000/);
    assert.match(sampleJobPage.body, /name="robots" content="noindex"/);

    const sitemap = await fetch(`${origin}/sitemap.xml`).then(response => response.text());
    assert.match(sitemap, new RegExp(`/a/${hiring.id}`));
    assert.match(sitemap, new RegExp(`/b/${profile.slug}`));
    assert.doesNotMatch(sitemap, new RegExp(`/a/${seeking.id}`));
    assert.doesNotMatch(sitemap, /sample-(?:job|worker)-/);

    const businessPageResponse = await fetch(`${origin}/b/${profile.slug}?lang=ar`);
    const businessHtml = await businessPageResponse.text();
    assert.equal(businessPageResponse.status, 200);
    assert.match(businessHtml, /lang="ar" dir="rtl"/);
    assert.match(businessHtml, new RegExp(marker));
    assert.match(businessHtml, new RegExp(`/a/${hiring.id}`));

    const ordinaryView = await fetch(`${origin}/a/${hiring.id}`, { headers: { "user-agent": "Mozilla/5.0 API flow test" } });
    assert.equal(ordinaryView.status, 200);
    const botView = await fetch(`${origin}/a/${hiring.id}`, { headers: { "user-agent": "Googlebot" } });
    assert.equal(botView.status, 200);
    const contactTap = await fetch(`${origin}/contact/${hiring.id}?text=Interested`, {
      redirect: "manual", headers: { "user-agent": "Mozilla/5.0 API flow test" }
    });
    assert.equal(contactTap.status, 302);
    assert.match(contactTap.headers.get("location"), new RegExp(`wa\\.me/${employerPhone}`));
    const botTap = await fetch(`${origin}/contact/${hiring.id}?text=bot`, {
      redirect: "manual", headers: { "user-agent": "Googlebot" }
    });
    assert.equal(botTap.status, 302);
    const dashboard = await fetch(`${origin}/api/employer/ads`, { headers: { cookie } }).then(response => response.json());
    const dashboardAd = dashboard.ads.find(row => row.id === hiring.id);
    assert.ok(dashboardAd);
    assert.equal(dashboardAd.views, 2, "Obvious bots should not count as ad page views.");
    assert.equal(dashboardAd.contact_taps, 1, "Obvious bots should not count as contact taps.");

    const renew = await fetch(`${origin}/api/employer/ads/${hiring.id}/renew`, {
      method: "POST", headers: { "content-type": "application/json", cookie }, body: "{}"
    });
    assert.equal(renew.status, 200);

    const otherPhone = `63${9}${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
    const otherOtp = await requestOtp(otherPhone, "198.51.100.33");
    const otherLogin = await postJson(origin, "/api/account/otp/verify", { phone: otherPhone, code: otherOtp.code });
    assert.equal(otherLogin.status, 200);
    const otherCookie = (otherLogin.headers.get("set-cookie") || "").split(";")[0];
    const otherProfile = await fetch(`${origin}/api/account/business`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: otherCookie },
      body: JSON.stringify({ name: "Other test business", area: "Hawalli", about: "Another unrelated business." })
    });
    assert.equal(otherProfile.status, 200);
    const crossAccountRemove = await fetch(`${origin}/api/employer/ads/${hiring.id}/remove`, {
      method: "DELETE", headers: { cookie: otherCookie }
    });
    assert.equal(crossAccountRemove.status, 200);
    assert.equal((await crossAccountRemove.json()).removed, false, "Employers must not remove another business's job.");
    employerPhones.add(otherPhone);

    const workerMe = await fetch(`${origin}/api/account/me`, { headers: { cookie: seeking.cookie } }).then(r => r.json());
    assert.equal(workerMe.authenticated, true);
    assert.equal(workerMe.business, null, "Workers must sign in without creating a business profile.");
    const workerAds = await fetch(`${origin}/api/account/ads`, { headers: { cookie: seeking.cookie } }).then(r => r.json());
    assert.ok(workerAds.ads.some(ad => ad.id === seeking.id));
    assert.ok(!workerAds.ads.some(ad => ad.id === hiring.id));
    const workerListings = await fetch(`${origin}/api/ads`, { headers: { cookie: seeking.cookie } }).then(r => r.json());
    assert.equal(workerListings.find(ad => ad.id === seeking.id).whatsapp, null, "Signing in without a business must not reveal worker numbers.");
    const workerContact = await fetch(`${origin}/contact/${seeking.id}`, { headers: { cookie: seeking.cookie }, redirect: "manual" });
    assert.equal(workerContact.status, 303, "Worker sign-in alone must not unlock worker contacts.");
    const ownedWorker = await fetch(`${origin}/api/account/ads/${seeking.id}`, { headers: { cookie: seeking.cookie } });
    assert.equal(ownedWorker.status, 200);
    assert.equal((await ownedWorker.json()).ad.description, seeking.input.description);
    const forbiddenWorker = await fetch(`${origin}/api/account/ads/${seeking.id}`, { headers: { cookie: otherCookie } });
    assert.equal(forbiddenWorker.status, 404);
    const anonymousRemove = await fetch(`${origin}/api/account/ads/${seeking.id}/remove`, { method: "DELETE" });
    assert.equal(anonymousRemove.status, 401);
    for (const legacy of ["status", "remove"]) {
      const retired = await postJson(origin, `/api/ads/${seeking.id}/${legacy}`, { token: randomUUID() });
      assert.equal(retired.status, 404, "Private-link routes must no longer exist.");
    }
    for (const [ad, ownerCookie, input] of [[hiring, cookie, validEmployerAd], [seeking, seeking.cookie, seeking.input]]) {
      const originalOwner = (await pool.query("select account_id from ads where id=$1", [ad.id])).rows[0].account_id;
      const invalid = await fetch(`${origin}/api/ads/${ad.id}`, {
        method: "PUT", headers: { cookie: ownerCookie, "content-type": "application/json" },
        body: JSON.stringify({ ...input, description: "a".repeat(801) })
      });
      assert.equal(invalid.status, 400);
      assert.deepEqual(await invalid.json(), { error: "eDetails", field: "description" });
      const crossEdit = await fetch(`${origin}/api/ads/${ad.id}`, {
        method: "PUT", headers: { cookie: otherCookie, "content-type": "application/json" },
        body: JSON.stringify(input)
      });
      assert.equal(crossEdit.status, 404, "Another account cannot edit an ad.");
      const crossRenew = await postJson(origin, `/api/account/ads/${ad.id}/renew`, {}, { cookie: otherCookie });
      assert.equal(crossRenew.status, 404, "Another account cannot renew an ad.");
      const edited = await fetch(`${origin}/api/ads/${ad.id}`, {
        method: "PUT", headers: { cookie: ownerCookie, "content-type": "application/json" },
        body: JSON.stringify({ ...input, whatsapp: otherPhone, salary: 250, description: `${marker} updated account-owned ad.` })
      });
      assert.equal(edited.status, 200, await edited.text());
      const saved = await pool.query("select whatsapp, salary, account_id, whatsapp_verified from ads where id = $1", [ad.id]);
      assert.equal(saved.rows[0].account_id, originalOwner, "Editing a contact must not transfer immutable account ownership.");
      assert.equal(saved.rows[0].whatsapp, ad.id === hiring.id ? employerPhone : otherPhone);
      if (ad.id === seeking.id) {
        assert.equal(saved.rows[0].whatsapp_verified, false, "A different contact is not automatically verified.");
        assert.equal((await fetch(`${origin}/api/account/ads/${ad.id}`, {headers:{cookie:otherCookie}})).status,404,
          "The verified owner of a new contact number must not gain someone else's ad.");
      }
      assert.equal(saved.rows[0].salary, 250);
      const renewed = await postJson(origin, `/api/account/ads/${ad.id}/renew`, {}, { cookie: ownerCookie });
      assert.equal(renewed.status, 200);
      assert.equal((await renewed.json()).renewed, true);
    }
    const crossOriginEdit = await fetch(`${origin}/api/ads/${seeking.id}`, {
      method: "PUT", headers: { cookie: seeking.cookie, origin: "https://unrelated.invalid", "content-type": "application/json" },
      body: JSON.stringify(seeking.input)
    });
    assert.equal(crossOriginEdit.status, 403);

    for (let i = 0; i < 3; i++) {
      const report = await fetch(`${origin}/api/ads/${hiring.id}/report`, { method: "POST", headers: { "x-forwarded-for": `198.51.100.${70+i}` } });
      assert.equal(report.status, 201);
    }
    const afterReports = await fetch(`${origin}/api/ads`).then(response => response.json());
    assert.equal(afterReports.some(row => row.id === hiring.id), false, "Three reports should hide a listing.");

    const employerRemove = await fetch(`${origin}/api/employer/ads/${hiring.id}/remove`, {
      method: "DELETE", headers: { cookie }
    });
    assert.equal(employerRemove.status, 200);
    assert.equal((await employerRemove.json()).removed, true);

    for (const ad of created.filter(item => item.id !== hiring.id)) {
      const removal = await fetch(`${origin}/api/account/ads/${ad.id}/remove`, {
        method: "DELETE",
        headers: { cookie: ad.cookie }
      });
      assert.equal((await removal.json()).removed, true, "The owner's signed-in session should remove its own ad.");
    }
    const logout = await postJson(origin, "/api/account/logout", {}, { cookie });
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get("set-cookie") || "", /Max-Age=0/);
    const loggedOut = await fetch(`${origin}/api/account/me`, { headers: { cookie } }).then(response => response.json());
    assert.equal(loggedOut.authenticated, false);

    const fixedOffOrigin = await startConfigServer({ DEV_FIXED_OTP: "off" });
    const fixedOffStatus = await fetch(`${fixedOffOrigin}/api/account/me`).then(response => response.json());
    assert.equal(fixedOffStatus.devFixedOtp, false, "DEV_FIXED_OTP=off should disable the shortcut.");
    assert.equal(fixedOffStatus.loginAvailable, false, "Without a provider or fixed test mode, sign-in must be unavailable rather than logging a code.");

    const tokenOrigin = await startConfigServer({ DEV_FIXED_OTP: "on", WHATSAPP_TOKEN: "configured-token" });
    const tokenStatus = await fetch(`${tokenOrigin}/api/account/me`).then(response => response.json());
    assert.equal(tokenStatus.devFixedOtp, false, "Setting WHATSAPP_TOKEN must disable the fixed code.");
    assert.equal(tokenStatus.phoneLoginAvailable, false, "A partial WhatsApp setup must not fall back to the fixed code.");
    assert.equal(tokenStatus.loginAvailable, true, "Email sign-in remains available independently of WhatsApp.");
    const tokenRequest = await postJson(tokenOrigin, "/api/account/otp/request", { phone: phone() });
    assert.equal(tokenRequest.status, 503, "A token without a phone-number ID must fail closed.");
    const disabledFixedVerify = await postJson(tokenOrigin, "/api/account/otp/verify", {
      phone: `96597762990`, code: "000000"
    });
    assert.equal(disabledFixedVerify.status, 400, "The fixed code must be rejected once WHATSAPP_TOKEN is set.");

    const productionPort = await unusedPort();
    const productionOrigin = `http://127.0.0.1:${productionPort}`;
    productionChild = spawn(process.execPath, ["server/index.js"], {
      cwd: root,
      env: {
        ...process.env,
        PORT: String(productionPort),
        NODE_ENV: "production",
        REPLIT_DEPLOYMENT: "1",
        DEV_FIXED_OTP: "on",
        SAMPLE_DATA: "on",
        WHATSAPP_LOGIN_ENABLED: "true", WHATSAPP_TOKEN: "",
        WHATSAPP_PHONE_NUMBER_ID: "",
        RESEND_API_KEY: "", resend_api_key: "", EMAIL_FROM: ""
      },
      stdio: "ignore"
    });
    await waitFor(`${productionOrigin}/health`, productionChild);
    const productionStatus = await fetch(`${productionOrigin}/api/account/me`).then(response => response.json());
    assert.equal(productionStatus.loginAvailable, false);
    assert.equal(productionStatus.devFixedOtp, false, "Production must refuse fixed OTP even when DEV_FIXED_OTP is on.");
    const productionListings = await fetch(`${productionOrigin}/api/ads`).then(response => response.json());
    assert.equal(productionListings.filter(row => row.is_sample && row.kind === "hiring").length, 0, "Production must never include retired sample jobs.");
    assert.equal(productionListings.some(row => row.is_sample && row.kind === "seeking"), false, "Production never includes sample workers.");
    const productionOtp = await postJson(productionOrigin, "/api/account/otp/request", { phone: phone() });
    assert.equal(productionOtp.status, 503);
    assert.equal((await productionOtp.json()).error, "login_coming_soon");
    productionChild.kill("SIGTERM");
    await Promise.race([
      new Promise(resolvePromise => productionChild.once("exit", resolvePromise)),
      delay(2_000)
    ]);
    productionChild = null;
    console.log("PASS shared worker/employer OTP, profile-backed posting, account ownership, edit/renew/remove, privacy, retired token routes, rate limits, samples, business pages, and stats.");
  } finally {
    await stopConfigChildren();
    if (productionChild?.exitCode === null) {
      productionChild.kill("SIGTERM");
      await Promise.race([
        new Promise(resolvePromise => productionChild.once("exit", resolvePromise)),
        delay(2_000)
      ]);
      if (productionChild.exitCode === null) productionChild.kill("SIGKILL");
    }
    const phones = [...employerPhones];
    if (phones.length) {
      await pool.query("delete from accounts where phone = any($1::text[])", [phones]).catch(() => {});
      await pool.query("delete from employer_sessions where phone = any($1::text[])", [phones]).catch(() => {});
      await pool.query("delete from businesses where phone = any($1::text[])", [phones]).catch(() => {});
      await pool.query("delete from employer_otp_challenges where phone = any($1::text[])", [phones]).catch(() => {});
    }
    for (const ad of created) {
      await pool.query("delete from ads where id = $1 or description = $2", [ad.id, ad.description]).catch(() => {});
    }
    if (phoneHashes.size || requestIpHashes.size) {
      await pool.query(
        "delete from employer_otp_send_events where phone_hash = any($1::text[]) or ip_hash = any($2::text[])",
        [[...phoneHashes], [...requestIpHashes]]
      ).catch(() => {});
    }
    await pool.query("delete from ads where description like $1", [`%${marker}%`]).catch(() => {});
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([
        new Promise(resolvePromise => child.once("exit", resolvePromise)),
        delay(2_000)
      ]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    if (output.includes("Request failed")) console.error(output);
  }
}

try {
  await main();
} catch (error) {
  console.error(`FAIL ${error.stack || error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
