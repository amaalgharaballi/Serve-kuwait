// Isolated development browser regression. Never uses configured delivery providers.
import assert from "node:assert/strict";
import { LANGS } from "../public/config.js";
import { STRINGS } from "../public/i18n.js";
import { spawn } from "node:child_process";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { randomInt, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import pg from "pg";
import { unusedPort } from "./test-browser.mjs";
import { assertBrandPage } from "./brand-browser-assertions.mjs";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const expectedOid = process.env.REPLIT_DEV_DATABASE_OID;
assert.match(expectedOid || "", /^\d+$/, "Set the confirmed development database OID.");
const target = await pool.query("select oid::text from pg_database where datname = current_database()");
assert.equal(target.rows[0].oid, expectedOid, "Refuse a database other than the confirmed development database.");
const appPort = await unusedPort();
const origin = `http://localhost:${appPort}`;
const appServer = spawn(process.execPath, ["server/index.js"], { env: {
  ...process.env, PORT: String(appPort), NODE_ENV: "development", REPLIT_DEPLOYMENT: "",
  SESSION_SECRET: randomUUID(), // Keep persistent IP rate-limit budgets isolated between test runs.
  DEV_FIXED_OTP: "on", SAMPLE_DATA: "on", WHATSAPP_LOGIN_ENABLED:"true", WHATSAPP_TOKEN: "", WHATSAPP_PHONE_NUMBER_ID: "",
  RESEND_API_KEY: "", resend_api_key: "", EMAIL_FROM: "", ADMIN_IDS: ""
}, stdio: "ignore" });
try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
    if (appServer.exitCode !== null) throw new Error("The isolated UI server exited.");
    try { if ((await fetch(`${origin}/health`)).ok) { ready = true; break; } } catch {}
    await wait(50);
  }
  assert.ok(ready, "The isolated UI server must start.");
  const config = await fetch(`${origin}/api/account/me`).then(r => r.json());
  assert.equal(config.devFixedOtp, true, "Refuse real WhatsApp delivery.");
  assert.equal(config.devFixedEmailOtp, true, "Refuse real email delivery.");
} catch (error) {
  appServer.kill("SIGTERM");
  await pool.end();
  throw error;
}
const marker = `UI TEST ${randomUUID().slice(0, 8)}`;
const phones = [0, 1, 2].map(() => `9651${randomInt(1_000_000, 9_999_999)}`);
phones.push(`91${randomInt(1_000_000_000, 9_999_999_999)}`);
const profile = await mkdtemp(`${tmpdir()}/account-ui-`);
const screenshotsDir = "generated-artifacts/design-check";
await mkdir(screenshotsDir, { recursive: true });
const portServer = createServer();
await new Promise(resolve => portServer.listen(0, "127.0.0.1", resolve));
const port = portServer.address().port;
await new Promise(resolve => portServer.close(resolve));
const browser = spawn("chromium", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
  `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`,
  "--remote-allow-origins=*", "about:blank"
], { stdio: "ignore" });
let socket;
const exceptions = [], pending = new Map();
let sequence = 0;

async function connect() {
  let target;
  for (let i = 0; i < 100; i++) {
    try {
      target = (await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json())).find(p => p.type === "page");
      if (target) break;
    } catch {}
    await wait(100);
  }
  assert.ok(target, "Chromium should start.");
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.method === "Runtime.exceptionThrown") {
      exceptions.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    }
    if (!message.id) return;
    const callbacks = pending.get(message.id);
    pending.delete(message.id);
    if (!callbacks) return;
    if (message.error) callbacks.reject(new Error(message.error.message));
    else callbacks.resolve(message.result);
  });
}
function send(method, params = {}) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Browser command timed out: ${method}`)); }, 20_000);
    pending.set(id, {
      resolve: value => { clearTimeout(timeout); resolve(value); },
      reject: error => { clearTimeout(timeout); reject(error); }
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
  return response.result.value;
}
const click = selector => evaluate(`(() => {
  const control = document.querySelector(${JSON.stringify(selector)});
  if (!control || !control.getClientRects().length) throw new Error("Control is not visible: " + ${JSON.stringify(selector)});
  control.scrollIntoView({ block: "center" });
  control.click();
})()`);
const fill = (selector, value) => evaluate(`(() => {
  const control = [...document.querySelectorAll(${JSON.stringify(selector)})]
    .find(el => el.matches("input,select,textarea"));
  if (!control) throw new Error("Missing form control");
  control.value = ${JSON.stringify(value)};
  control.dispatchEvent(new Event("input", { bubbles: true }));
  control.dispatchEvent(new Event("change", { bubbles: true }));
})()`);
async function until(expression, label) {
  for (let i = 0; i < 100; i++) {
    if (await evaluate(expression)) return;
    await wait(100);
  }
  const errors = await evaluate(`JSON.stringify({
    form: document.querySelector("#err")?.textContent,
    auth: document.querySelector("#workerAuthError")?.textContent,
    modal: document.querySelector("#employerContent .err")?.textContent
  })`);
  throw new Error(`Timed out: ${label}. ${errors}`);
}
async function inspectLayout(label, language, width) {
  await evaluate("document.fonts.ready.then(() => true)");
  await assertBrandPage(evaluate, `${label} ${language} ${width}px`);
  const problems = await evaluate(`(() => {
      const width = document.documentElement.clientWidth;
      const selector = "header button, header select, header .logo, #post input, #post select, #post textarea, #post button, #myAds button, #myAds a, #myBusiness button, #myBusiness a, #myBusiness summary, #employerDialog input, #employerDialog select, #employerDialog textarea, #employerDialog button, .row-main, .listing-title, .listing-chip, .language-links a, .ad-contact .btn, .business-job .text-button, .field-error";
      const visible = el => el.getClientRects().length > 0 && !el.closest("details:not([open]) .menu-items");
      const scrollsHorizontally = el => {
        for (let parent = el.parentElement; parent; parent = parent.parentElement) {
          if (["auto", "scroll"].includes(getComputedStyle(parent).overflowX) &&
              parent.scrollWidth > parent.clientWidth + 1) return true;
        }
        return false;
      };
      const issues = [...document.querySelectorAll(selector)].filter(visible)
        .map(el => ({ name: el.id || el.name || el.textContent.slice(0, 20),
          left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right,
          scrollable: scrollsHorizontally(el),
          clipped: el.tagName !== "SELECT" && el.tagName !== "INPUT" && el.scrollWidth > el.clientWidth + 2 }))
        .filter(el => ((!el.scrollable && (el.left < -1 || el.right > width + 1)) || el.clipped));
      if (document.documentElement.scrollWidth > width + 1) issues.push({name:"document overflow"});
      for (const group of document.querySelectorAll(".phone-control,.row2,.context-actions,.roles,header .wrap,.header-actions")) {
        const controls = [...group.children].filter(visible);
        for (let i=0;i<controls.length;i++) for (let j=i+1;j<controls.length;j++) {
          const a=controls[i].getBoundingClientRect(), b=controls[j].getBoundingClientRect();
          if (Math.min(a.right,b.right)-Math.max(a.left,b.left)>2 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>2) {
            issues.push({name:"overlapping controls",group:group.className});
          }
        }
        if (group.matches(".phone-control") && controls.length===2) {
          const a=controls[0].getBoundingClientRect(),b=controls[1].getBoundingClientRect();
          if (a.right>b.left+1 || Math.abs(a.top-b.top)>1) issues.push({name:"phone prefix must be left of number on one row"});
        }
      }
      return issues;
    })()`);
  assert.deepEqual(problems, [], `${label}: ${language} must fit without overlap at ${width}px.`);
  if (["home and header", "My business", "empty My business", "My ads", "empty My ads", "job posting form", "business profile", "sign-in modal", "public job ad", "public business", "worker work tiles", "worker about and optional details", "worker form and inline sign-in", "live confirmation"].includes(label) && ["en", "ar"].includes(language)) {
    await evaluate("window.scrollTo(0,0)");
    const shot = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(`${screenshotsDir}/${label.replaceAll(" ", "-")}-${language}-${width}.png`, Buffer.from(shot.data, "base64"));
  }
}
async function checkLayout(label, menuSelector) {
  if (process.env.SKIP_LAYOUT_CHECKS === "1") return;
  if (process.env.LAYOUT_LABELS && !process.env.LAYOUT_LABELS.split(",").includes(label)) return;
  for (const width of (label==="worker about and optional details" ? [375,390,1280] : [375,1280])) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: width === 375 ? 812 : 900, deviceScaleFactor: 1, mobile: width === 375 });
    for (const { code: language } of LANGS) {
      await fill("#lang", language);
      await wait(60);
      if (menuSelector) await click(menuSelector);
      await inspectLayout(label, language, width);
      if(label==="worker about and optional details"){
        const options=await evaluate(`(() => {
          const group=document.querySelector("#transferRadios"),saved=group.querySelector(":checked")?.value;
          const rows=[...group.querySelectorAll("label")].map(label=>{
            const input=label.querySelector("input"),copy=label.querySelector(".transfer-option-copy");
            const r=label.getBoundingClientRect(),i=input.getBoundingClientRect(),c=copy.getBoundingClientRect();
            label.click();
            return {wide:Math.abs(r.width-group.getBoundingClientRect().width)<1,tall:r.height>=48,
              fits:copy.scrollWidth<=copy.clientWidth+1,
              aligned:document.dir==="rtl"?c.right<=i.left:c.left>=i.right,works:input.checked};
          });
          if(saved)group.querySelector('input[value="'+saved+'"]').checked=true;
          return rows;
        })()`);
        assert.equal(options.length,3);
        assert.ok(options.every(row=>row.wide&&row.tall&&row.fits&&row.aligned&&row.works),JSON.stringify(options));
      }
      if (menuSelector) await evaluate("document.querySelector('.ad-menu[open]').open = false");
    }
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await fill("#lang", "en");
  console.log(`PASS 375px + desktop, enabled languages: ${label}`);
}
async function checkPublicLayout(path, label) {
  if (process.env.SKIP_LAYOUT_CHECKS === "1") return;
  if (process.env.LAYOUT_LABELS && !process.env.LAYOUT_LABELS.split(",").includes(label)) return;
  for (const width of [375, 1280]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: width === 375 ? 812 : 900, deviceScaleFactor: 1, mobile: width === 375 });
    for (const { code: language } of LANGS) {
      const url = `${origin}${path}?lang=${language}`;
      await send("Page.navigate", { url });
      await until(`location.href === ${JSON.stringify(url)} && document.readyState === "complete" && document.documentElement.lang === "${language}"`, `${label} ${language}`);
      await inspectLayout(label, language, width);
    }
  }
  console.log(`PASS 375px + desktop, enabled languages: ${label}`);
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await send("Page.navigate", { url: `${origin}/?lang=en` });
  await until('document.querySelector("#accountBtn")?.textContent === "My account"', "return to signed-in app");
}
async function menuAction(attribute, action) {
  const selector = `[${attribute}="${action}"][data-ad-id]`;
  await until(`(() => {const el=document.querySelector(${JSON.stringify(selector)});return el && !el.disabled && !el.closest("#myAds,#myBusiness").hidden;})()`, "account menu ready");
  await click(selector);
  if (action === "remove") {
    await until('document.querySelector("#confirmActionDialog")?.open', "in-page ad removal confirmation");
    await click('#confirmActionDialog [data-confirm="accept"]');
  }
}

async function checkSignedInJobActions(hasProfile) {
  for (const { code } of LANGS) {
    const expected = code === "ar" ? "نشر فرصة عمل" : code === "en" ? "Post a job opening" : STRINGS[code].postHiring;
    await click("#home");
    await fill("#lang", code);
    for (const tab of ["#roleJob", "#roleWorker"]) {
      await click(tab);
      const hiringCopy = code === "ar" ? "تبحث عن موظف؟ انشر وظيفة" : "Hiring? Post a job opening";
      assert.equal(await evaluate('document.querySelector("#postBtn [data-posting-copy]").textContent'), hiringCopy);
      assert.equal(await evaluate(`document.querySelector("#postingOptions").firstElementChild.id`), tab === "#roleWorker" ? "postBtn" : "workerInviteBtn");
      assert.equal(await evaluate('["postBtn","workerInviteBtn"].every(id=>document.getElementById(id).getClientRects().length>0)'), true, "Both posting actions remain available after sign-in.");
      await click("#workerInviteBtn");
      await until('!document.querySelector("#post").hidden && document.querySelector("[data-worker-step=\\"0\\"]").getClientRects().length>0', "worker posting remains available after sign-in");
      await click("#home");
      await click(tab);
      await click("#postBtn");
      if (hasProfile) {
        await until('!document.querySelector("#post").hidden', "signed-in job form");
        assert.equal(await evaluate('document.querySelector("[name=salary_h]").getClientRects().length>0'), true);
        await click("#home");
      } else {
        await until('document.querySelector("#employerDialog").open && document.querySelector("[data-employer-form=profile]")?.getClientRects().length', "business profile required");
        await click("#closeEmployerDialog");
      }
    }
    await click("#accountBtn");
    await until(`!document.querySelector(${JSON.stringify(hasProfile ? "#myBusiness" : "#myAds")}).hidden`, "account navigation completed");
    if (hasProfile) assert.equal(await evaluate('document.querySelector("[data-employer-action=post]").textContent'), expected);
    if (!hasProfile) {
      await until('!document.querySelector("#myAds").hidden', "signed-in account page");
      assert.equal(await evaluate('document.querySelector("#postFromMyAds").textContent'), expected);
      const empty = await evaluate('document.querySelector("#myAdsList .empty").textContent');
      if (["en", "ar"].includes(code)) assert.ok(code === "ar" ? /فرص(?:ة)? عمل|وظائف/.test(empty) && empty.includes("عمال") : empty.includes("job opening") && empty.includes("workers"));
      await click("#postFromMyAds");
      await until('document.querySelector("#employerDialog").open && document.querySelector("[data-employer-form=profile]")?.getClientRects().length', "account job CTA requires business profile");
      await click("#closeEmployerDialog");
    }
  }
  await fill("#lang", "en");
  await click("#accountBtn");
  await until(`!document.querySelector(${JSON.stringify(hasProfile ? "#myBusiness" : "#myAds")}).hidden`, "return to account");
}

async function checkRemovalRecovery(attribute, errorSelector) {
  const selector = `[${attribute}="remove"][data-ad-id]`;
  await evaluate(`window.__originalRemovalFetch=window.fetch;window.__failedRemovalCount=0;
    window.fetch=(...args)=>{
      if(String(typeof args[0]==="string"?args[0]:args[0].url).includes("/remove")){
        window.__failedRemovalCount++;
        return new Promise(resolve=>{window.__releaseRemoval=()=>resolve(new Response(JSON.stringify({error:"server_error"}),{status:503,headers:{"Content-Type":"application/json"}}));});
      }return window.__originalRemovalFetch(...args);
    };`);
  try {
    await click(selector);await until('document.querySelector("#confirmActionDialog")?.open',"cancel removal");
    await click('#confirmActionDialog [data-confirm="cancel"]');
    await until(`!document.querySelector(${JSON.stringify(selector)}).disabled`,"cancel reenables removal");
    assert.equal(await evaluate("window.__failedRemovalCount"),0);
    await until(`document.activeElement.matches(${JSON.stringify(selector)})`,"Cancel restores the logical action after rerender");
    await click(selector);await until('document.querySelector("#confirmActionDialog")?.open',"Escape removal");
    await send("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
    await send("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
    await until('!document.querySelector("#confirmActionDialog")',"Escape dismissed removal");
    assert.equal(await evaluate("window.__failedRemovalCount"),0);
    await click(selector);await until('document.querySelector("#confirmActionDialog")?.open',"failed removal confirmation");
    await evaluate('(()=>{const accept=document.querySelector("#confirmActionDialog [data-confirm=accept]");accept.click();accept.click();})()');
    await until("window.__failedRemovalCount===1","one pending removal request");
    await click(selector);
    assert.equal(await evaluate("window.__failedRemovalCount"),1);
    assert.equal(await evaluate('!!document.querySelector("#confirmActionDialog")'),false);
    await evaluate("window.__releaseRemoval()");
    await until(`document.querySelector(${JSON.stringify(errorSelector)})?.textContent.includes("Something went wrong")`,"inline removal failure");
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(selector)}).disabled`),false);
    await until('document.activeElement===document.querySelector("main")||!!document.activeElement.closest("main")',"focus returns to the management screen after failure");
  } finally {
    await evaluate("window.fetch=window.__originalRemovalFetch;window.__releaseRemoval?.();delete window.__releaseRemoval;");
  }
}

try {
  await connect();
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.confirm = () => { throw new Error("Native confirmation must not be used by account screens"); };
    window.alert = () => { throw new Error("Native alert must not be used by account screens"); };
  ` });
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await send("Page.navigate", { url: `${origin}/?lang=en` });
  await until(`document.readyState==="complete" && document.querySelector("#lang")?.options.length===${LANGS.length} && document.querySelector("#roleWorker")?.getAttribute("aria-pressed")==="true"`, "Workers home loaded");
  for (const { code: language } of LANGS) {
    await fill("#lang", language);
    await evaluate(`(() => {
      window.__confirmationResult = "waiting";
      import("/confirmation.js?v=centered-modal-1").then(({confirmAction}) => {
        confirmAction({title:"Confirm <test>",message:"Literal <img src=x> must stay text.",confirmLabel:"Remove",cancelLabel:"Cancel",lang:${JSON.stringify(language)},trigger:document.querySelector("#accountBtn")})
          .then(value => window.__confirmationResult=value);
      });
    })()`);
    await until('document.querySelector("#confirmActionDialog")?.open', "in-page confirmation opened");
    assert.equal(await evaluate('document.activeElement.dataset.confirm'), "cancel");
    await send("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
    await send("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
    assert.equal(await evaluate('document.activeElement.dataset.confirm'),"accept");
    assert.equal(await evaluate('document.querySelector("#confirmActionDialog img")'), null);
    await evaluate('import("/confirmation.js?v=centered-modal-1").then(({confirmAction})=>confirmAction({})).then(value=>window.__duplicateConfirmation=value)');
    assert.equal(await evaluate("window.__duplicateConfirmation"), false, "Repeated clicks must not open a second confirmation.");
    await inspectLayout("account confirmation", language, 375);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await until("window.__confirmationResult===false", "Escape cancels in-page confirmation");
    await until('document.activeElement.id==="accountBtn"',"focus restored after Escape");
  }
  await evaluate(`(()=>{const host=document.createElement("dialog");host.id="nestedTestDialog";
    host.innerHTML='<button id="nestedTestTrigger" type="button">Nested action</button>';document.body.append(host);host.showModal();
    import("/confirmation.js?v=centered-modal-1").then(({confirmAction})=>confirmAction({title:"Nested confirmation",message:"Keep the original dialog open.",confirmLabel:"Remove",cancelLabel:"Cancel",trigger:document.querySelector("#nestedTestTrigger")}))
      .then(value=>window.__nestedConfirmation=value);})()`);
  await until('document.querySelector("#confirmActionDialog")?.open',"confirmation above an existing dialog");
  await click('#confirmActionDialog [data-confirm="cancel"]');
  await until("window.__nestedConfirmation===false","nested cancellation");
  await until('document.querySelector("#nestedTestDialog").open&&document.activeElement.id==="nestedTestTrigger"',"nested dialog keeps focus after cancellation");
  await evaluate('document.querySelector("#nestedTestDialog").close();document.querySelector("#nestedTestDialog").remove()');
  await fill("#lang", "en");
  await checkLayout("home and header");
  await click("#roleWorker");
  await checkLayout("public worker listings");
  await click("#roleJob");
  await click("#workerInviteBtn");
  await until('!document.querySelector("#post").hidden && !document.querySelector("#form").hidden', "worker form ready");
  await click("#workerStepNext");
  assert.match(await evaluate('document.querySelector("#workerStepError").textContent'), /type of work/);
  assert.equal(await evaluate('document.activeElement.dataset.workerCategory'), "kitchen");
  await checkLayout("worker work tiles");
  await click('[data-worker-category="cafe"]');
  await click('[data-worker-job="Barista"]');
  await click("#workerStepNext");
  await until('!document.querySelector("[data-worker-step=\\"1\\"]").hidden', "about worker");
  await click("#workerStepNext");
  assert.equal(await evaluate('document.activeElement.id'), "workerNameInput");
  await fill("#workerNameInput", "Test Worker");
  await fill("#workerNoteInput", `${marker} worker with cafe experience in Kuwait.`);
  await click('[data-experience="3-5"]');
  await click('[data-language="en"]');
  await click('[data-language="ar"]');
  await click("#workerExtraSummary");
  for (const [name, value] of Object.entries({ area: "Salmiya", age: "30", salary_s: "220" })) await fill(`[name=${name}]`, value);
  await click('[name=can_transfer][value=ready]');
  await checkLayout("worker about and optional details");
  await click("#workerStepBack");
  assert.equal(await evaluate('document.querySelector("[data-worker-job=Barista]").getAttribute("aria-pressed")'), "true");
  await click("#workerStepNext");
  assert.equal(await evaluate('document.querySelector("#workerNameInput").value'), "Test Worker");
  await click("#workerStepNext");
  await until('!document.querySelector("#workerInlineAuth").hidden', "inline sign-in");
  assert.equal(await evaluate('document.querySelector("#workerWhatsAppOptIn").checked'),false);
  assert.equal(await evaluate('document.querySelector("#workerWhatsAppOptIn").required'),false);
  assert.equal(await evaluate('document.querySelector("#workerWhatsAppOptInText").textContent'),
    "Serve Kuwait can message me on WhatsApp about jobs that match my profile");
  await fill("#lang","ar");
  assert.equal(await evaluate('document.querySelector("#workerWhatsAppOptInText").textContent'),
    "أوافق أن تتواصل معي Serve Kuwait عبر واتساب بخصوص وظائف تناسب ملفي");
  await checkLayout("worker WhatsApp consent Arabic RTL");
  await fill("#lang","en");
  await click("#workerWhatsAppOptIn");
  await click("#workerInKuwait");
  await checkLayout("worker form and inline sign-in");
  await fill("#workerLoginPhone", phones[0].slice(3));
  await fill("#workerLoginMethod", "phone");
  await click("#workerSendCode");
  await until('!document.querySelector("#workerCodeStep").hidden', "inline code");
  await checkLayout("worker verification form");
  await fill("#workerLoginCode", "000000");
  await click("#workerVerifyPublish");
  await until('!document.querySelector("#done").hidden', "worker published");
  assert.match(await evaluate('document.querySelector("#doneTitle").textContent'), /You’re live!/);
  assert.match(await evaluate('document.querySelector("#doneTitle").textContent'), /أنت الآن ظاهر/);
  const shareText = await evaluate('new URL(document.querySelector("#workerLiveShare").href).searchParams.get("text")');
  assert.match(shareText, /\/a\/[0-9a-f-]{36}/);
  assert.ok(!shareText.includes(phones[0]) && !/token|session/i.test(shareText), "Sharing must use only the public ad URL.");
  assert.equal(await evaluate('document.querySelector("#accountBtn").textContent'), "My account");
  assert.equal(await evaluate('!!document.querySelector("#removeUrl,#copyLink,#sendToMe,#verify")'), false);
  await checkLayout("live confirmation");
  await fill("#lang", "ar");
  assert.match(await evaluate('document.querySelector("#doneTitle").textContent'), /You’re live!/);
  assert.match(await evaluate('document.querySelector("#doneTitle").textContent'), /أنت الآن ظاهر/);
  assert.equal(await evaluate('document.querySelector("#workerLiveShare").textContent'), "شارك عبر واتساب");
  await fill("#lang", "en");
  await click("#viewAd");
  await checkLayout("expanded worker listing");
  await click("#accountBtn");
  await until('!document.querySelector("#myAds").hidden && document.querySelector("[data-my-ad-action=edit]")', "My ads");
  assert.equal(await evaluate('document.querySelector("#postFromMyAds").textContent'), "Post a job opening");
  await checkLayout("My ads");
  await checkLayout("worker ad actions");
  const workerAdId = await evaluate(`fetch("/api/account/ads").then(r=>r.json()).then(data=>data.ads.find(ad=>ad.description.startsWith(${JSON.stringify(marker)})).id)`);
  const consent=await evaluate(`fetch("/api/account/ads/${workerAdId}").then(r=>r.json()).then(data=>({optedIn:data.ad.whatsapp_opt_in,at:data.ad.whatsapp_opt_in_at}))`);
  assert.equal(consent.optedIn,true);assert.ok(consent.at);
  await checkPublicLayout(`/a/${workerAdId}`, "public worker ad");
  assert.equal(await evaluate('document.querySelector("#accountBtn").textContent'), "My account");
  await click("#accountBtn");
  await until('!document.querySelector("#myAds").hidden && document.querySelector("[data-my-ad-action=edit]")', "worker manager after public page");
  await menuAction("data-my-ad-action", "edit");
  await until('!document.querySelector("#post").hidden && !document.querySelector("#form").hidden', "worker edit");
  assert.equal(await evaluate('document.querySelector("[name=salary_s]").value'), "220");
  assert.equal(await evaluate('document.querySelector("#workerWhatsAppOptIn").checked'),true);
  await click("#workerStepNext");
  assert.equal(await evaluate('document.querySelector("[data-experience=\\"3-5\\"]").getAttribute("aria-pressed")'), "true");
  assert.equal(await evaluate('document.querySelector("[data-language=en]").getAttribute("aria-pressed")'), "true");
  await evaluate('document.querySelector(".worker-extra-details").open = true');
  await fill("[name=salary_s]", "230");
  await fill("#workerNoteInput", `${marker} edited worker with more cafe experience.`);
  await click("#workerStepNext");
  await click("#workerWhatsAppOptIn");
  await click("#workerStepNext");
  await until('!document.querySelector("#done").hidden', "worker updated");
  assert.equal(await evaluate(`fetch("/api/account/ads/${workerAdId}").then(r=>r.json()).then(data=>data.ad.whatsapp_opt_in)`),false);
  assert.equal(await evaluate('document.querySelector("#done h1").textContent'), "Your ad has been updated");
  await click("#manageAds");
  await until('document.querySelector("[data-my-ad-action=renew]")', "worker manager");
  // Exercise custom titles through the real UI/API/database, preserving the ad ID.
  await menuAction("data-my-ad-action", "edit");
  await until('!document.querySelector("#post").hidden', "custom-title editor");
  await click('[data-worker-category="kitchen"]');
  await click('[data-worker-job="__custom_job_title__"]');
  await fill("#workerOtherInput","Food prep supervisor");
  await checkLayout("worker custom job title");
  await click("#workerStepNext");await click("#workerStepNext");await click("#workerStepNext");
  await until('!document.querySelector("#done").hidden', "custom title saved");
  let savedTitle=(await pool.query("select id,category,job_title,job_title_custom from ads where id=$1",[workerAdId])).rows[0];
  assert.equal(savedTitle.id,workerAdId);assert.equal(savedTitle.category,"kitchen");
  assert.equal(savedTitle.job_title,"Food prep supervisor");assert.equal(savedTitle.job_title_custom,true);
  await click("#manageAds");
  await until('!document.querySelector("#myAds").hidden&&!!document.querySelector("[data-my-ad-action=edit]")', "custom-title manager");
  await menuAction("data-my-ad-action", "edit");
  await until('!document.querySelector("#post").hidden', "custom title reopened");
  assert.equal(await evaluate('document.querySelector("#workerOtherInput").value'),"Food prep supervisor");
  assert.equal(await evaluate('document.querySelector("[name=category]").value'),"kitchen");
  await fill("#workerOtherInput","Cook");
  await click("#workerStepNext");await click("#workerStepNext");await click("#workerStepNext");
  await until('!document.querySelector("#done").hidden', "literal preset-name edit saved");
  savedTitle=(await pool.query("select id,job_title,job_title_custom from ads where id=$1",[workerAdId])).rows[0];
  assert.equal(savedTitle.id,workerAdId);assert.equal(savedTitle.job_title,"Cook");assert.equal(savedTitle.job_title_custom,true);
  await fill("#lang","ar");await click("#viewAd");
  assert.equal(await evaluate(`document.querySelector("#ad-${workerAdId} .ticket-copy strong").textContent`),"Cook");
  await fill("#lang","en");await click("#accountBtn");
  await until('!document.querySelector("#myAds").hidden&&!!document.querySelector("[data-my-ad-action=renew]")', "updated worker manager");
  await menuAction("data-my-ad-action", "renew");
  await wait(300);
  await checkRemovalRecovery("data-my-ad-action","#myAdsError");
  await menuAction("data-my-ad-action", "remove");
  await until('!document.querySelector("[data-my-ad-action=edit]")', "worker removed");
  await click("#workerLogout");
  await until('document.querySelector("#accountBtn").textContent === "Sign in"', "worker logout");
  console.log("PASS worker inline OTP, publish, edit, renew, remove, logout.");

  await click("#roleJob");
  await fill("#lang", "ar");
  await click("#workerInviteBtn");
  await click('[data-worker-category="other"]');
  await fill("#workerOtherInput", "سائق");
  await click("#workerStepNext");
  assert.match(await evaluate('document.querySelector("#workerStepError").textContent'), /لا يمكن/);
  await click('[data-worker-category="cleaning"]');
  await click('[data-worker-job="Cleaner (commercial)"]');
  await click("#workerStepNext");
  await fill("#workerNameInput", "باحث تجريبي");
  await fill("#workerNoteInput", "123456789012");
  await click("#workerStepNext");
  assert.equal(await evaluate('document.activeElement.id'), "workerNoteInput", "Unsafe notes must be caught before requesting a code.");
  assert.equal(await evaluate('document.querySelector("#workerNoteInput").getAttribute("aria-invalid")'), "true");
  await fill("#workerNoteInput", "");
  assert.equal(await evaluate('document.querySelector("#workerNoteInput").value'), "");
  await click("#workerStepNext");
  assert.equal(await evaluate('document.querySelector("[name=worker_phone_country]").value'), "965");
  await fill("#workerLoginMethod", "phone");
  await fill("[name=worker_phone_country]", "91");
  await fill("#workerLoginPhone", phones[3].slice(2));
  await click("#workerInKuwait");
  await click("#workerSendCode");
  await until('!document.querySelector("#workerCodeStep").hidden', "minimal Arabic worker code");
  await fill("#workerLoginCode", "000000");
  await click("#workerVerifyPublish");
  await until('!document.querySelector("#done").hidden', "minimal worker published");
  const minimal = await evaluate('fetch("/api/account/ads").then(r=>r.json()).then(data=>data.ads[0])');
  assert.equal(minimal.lang, "ar");
  assert.equal(minimal.description, "");
  assert.equal(minimal.area, "");
  assert.equal(minimal.age, null);
  assert.equal(minimal.salary, null);
  assert.equal(minimal.experience_band, null);
  assert.deepEqual(minimal.languages_spoken, []);
  assert.equal(minimal.whatsapp, phones[3]);
  const publicMinimal = await evaluate(`fetch("/api/ads").then(r=>r.json()).then(ads=>ads.find(ad=>ad.id===${JSON.stringify(minimal.id)}))`);
  assert.equal(publicMinimal.whatsapp, null, "A worker session must not unlock worker contacts.");
  await click("#manageAds");
  await until('!document.querySelector("#myAds").hidden', "minimal worker manager");
  await click("#workerLogout");
  await until(`document.querySelector("#accountBtn").textContent === ${JSON.stringify(STRINGS.ar.signIn)}`, "minimal worker logout");
  await fill("#lang", "en");
  console.log("PASS Arabic minimum-details worker posting, international contact, scope validation and unchanged code sign-in/contact privacy.");

  await click("#roleWorker");
  await click("#postBtn");
  await until('document.querySelector("#employerDialog").open && document.querySelector("[data-employer-form=identity]")?.getClientRects().length', "login modal");
  await fill("[data-employer-form=identity] [name=method]", "phone");
  await checkLayout("sign-in modal");
  await fill("[data-employer-form=identity] [name=phone]", phones[1].slice(3));
  await click("[data-employer-form=identity] [type=submit]");
  await until('document.querySelector("[data-employer-form=code]")', "code modal");
  await checkLayout("code modal");
  await fill("[name=code]", "000000");
  await click("[data-employer-form=code] [type=submit]");
  await until('document.querySelector("[data-employer-form=profile]")', "required profile");
  await checkLayout("business profile");
  await fill("[data-employer-form=profile] [name=name]", `${marker} Cafe`);
  await fill("[data-employer-form=profile] [name=area]", "Salmiya");
  await fill("[data-employer-form=profile] [name=about]", "Test cafe business in Kuwait.");
  await click("[data-employer-form=profile] [type=submit]");
  await until('!document.querySelector("#post").hidden && !document.querySelector("#form").hidden && !document.querySelector("#employerDialog").open', "profile to job form");
  await click("#accountBtn");
  await until('!document.querySelector("#myBusiness").hidden && document.querySelector("#myBusiness .empty")', "empty business account");
  await checkLayout("empty My business");
  await click("#myBusiness .empty [data-employer-action=post]");
  await until('!document.querySelector("#post").hidden && !document.querySelector("#form").hidden', "first-opening action");
  await checkLayout("job posting form");
  await click("#submitBtn");
  assert.equal(await evaluate('document.activeElement.closest("#hiringCategoryChoices")?.id'), "hiringCategoryChoices");
  assert.ok(await evaluate('document.querySelector("#hiringCategoryChoices").getAttribute("aria-describedby")?.startsWith("field-error-")'), "Posting errors are inline and accessible.");
  await fill("[name=category]", "cafe");
  await fill("[name=job_title]", "Barista");
  await fill("[name=salary_h]", "250");
  await fill("textarea[name=description]", `${marker} hiring experienced barista for a cafe.`);
  await click('label:has(textarea[name=description]) + .bilingual-add');
  await fill("#description-translation", "نبحث عن باريستا ذي خبرة للعمل في مقهى.");
  await checkLayout("bilingual employer job details");
  await click("[name=isBusiness]");
  await click("[name=noFees]");
  await click("#submitBtn");
  await until('!document.querySelector("#done").hidden', "employer published");
  await click("#viewAd");
  await checkLayout("expanded job listing");
  await click("#accountBtn");
  await until('document.querySelector("[data-employer-action=edit][data-ad-id]")', "My business");
  await checkLayout("My business");
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#myBusiness .account-hero")).backgroundColor'), "rgb(14, 76, 146)");
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#myBusiness [data-employer-action=post]")).backgroundColor'), "rgb(242, 179, 61)");
  assert.equal(await evaluate('!!document.querySelector("#myBusiness [data-account-verified=whatsapp]")'), true);
  assert.equal(await evaluate('!!document.querySelector("#myBusiness [data-account-verified=email]")'), false);
  assert.equal(await evaluate('!!document.querySelector("#myBusiness .account-verification-notice")'), false);
  assert.equal(await evaluate('!!document.querySelector("#myBusiness .ad-menu")'), false);
  assert.match(await evaluate('document.querySelector("#businessJobsTitle").closest(".account-section-heading").querySelector(":scope > span").textContent'), /^1\b/);
  assert.match(await evaluate('document.querySelector("#myBusiness .account-job-ticket").textContent'), /250/);
  for (const action of ["edit", "renew", "remove"]) {
    assert.equal(await evaluate(`document.querySelector("#myBusiness [data-employer-action=${action}][data-ad-id]").getClientRects().length>0`), true, `${action} must be visible without opening a menu.`);
  }
  await click("#myBusiness [data-employer-action=edit]:not([data-ad-id])");
  await until('document.querySelector("[data-employer-form=profile]")?.getClientRects().length>0', "edit business contact");
  await fill("[data-employer-form=profile] [name=whatsapp_country]", "91");
  await fill("[data-employer-form=profile] [name=whatsapp_number]", phones[3].slice(2));
  await click("[data-employer-form=profile] [type=submit]");
  await until('!!document.querySelector("#myBusiness .account-verification-notice")', "different contact stays unverified");
  assert.equal(await evaluate('!!document.querySelector("#myBusiness [data-account-verified=whatsapp]")'), false, "A different verified login phone must not verify the business contact.");
  await click("#myBusiness [data-employer-action=link-phone]");
  await until('document.querySelector("[data-employer-form=link-phone]")?.getClientRects().length>0', "verify changed contact");
  assert.equal(await evaluate('document.querySelector("[data-link-phone] [name=phone_country]").value'), "91");
  assert.equal(await evaluate('document.querySelector("[data-link-phone] [name=phone]").value'), phones[3].slice(2));
  await click("#closeEmployerDialog");
  await click("#myBusiness [data-employer-action=edit]:not([data-ad-id])");
  await until('document.querySelector("[data-employer-form=profile]")?.getClientRects().length>0', "restore business contact");
  await fill("[data-employer-form=profile] [name=whatsapp_country]", "965");
  await fill("[data-employer-form=profile] [name=whatsapp_number]", phones[1].slice(3));
  await click("[data-employer-form=profile] [type=submit]");
  await until('!!document.querySelector("#myBusiness [data-account-verified=whatsapp]")', "original verified business contact restored");
  const designJobId = await evaluate('document.querySelector("#myBusiness [data-employer-action=edit][data-ad-id]").dataset.adId');
  await pool.query("update ads set expires_at=now()-interval '1 minute' where id=$1", [designJobId]);
  // The fixture changes server time/data out of band; reload rather than testing
  // the dashboard's intentionally cached pre-mutation snapshot.
  await send("Page.navigate", { url: `${origin}/?lang=en` });
  await until('document.readyState==="complete" && document.querySelector("#accountBtn")?.textContent==="My account"', "reload expired fixture");
  await click("#accountBtn");
  await until('document.querySelector("#myBusiness .account-job-ticket")?.textContent.includes("Expired")', "expired job ticket");
  await menuAction("data-employer-action", "renew");
  await until('document.querySelector("#myBusiness .account-job-ticket")?.textContent.includes("Live")', "ticket renewed back to live");
  assert.equal(await evaluate('document.querySelector("#employerDialog").open'), false, "Business management must not be a popup.");
  assert.equal(await evaluate('document.querySelector("#myBusiness").hidden'), false);
  await click("#home");
  await click("#roleWorker");
  await checkLayout("employer worker home");
  assert.equal(await evaluate(`(() => {
    const primary=document.querySelector("#postBtn").getBoundingClientRect(), secondary=document.querySelector("#workerInviteBtn").getBoundingClientRect();
    return Math.abs(primary.width-secondary.width)<1 && Math.abs(primary.height-secondary.height)<1;
  })()`), true, "Posting options should have matching dimensions.");
  await click("#accountBtn");
  await until('!document.querySelector("#myBusiness").hidden', "return to business screen");
  await checkLayout("employer job actions");
  const employerPageData = await evaluate(`Promise.all([fetch("/api/account/me").then(r=>r.json()),fetch("/api/employer/ads").then(r=>r.json())]).then(([me,data])=>({slug:me.business.slug,id:data.ads.find(ad=>ad.description.startsWith(${JSON.stringify(marker)})).id}))`);
  await checkPublicLayout(`/a/${employerPageData.id}`, "public job ad");
  await checkPublicLayout(`/b/${employerPageData.slug}`, "public business");
  await click("#accountBtn");
  await until('!document.querySelector("#myBusiness").hidden', "business manager after public pages");
  await click("#myBusiness [data-employer-action=edit]:not([data-ad-id])");
  await until('document.querySelector("#employerDialog").open && document.querySelector("[data-employer-form=profile]")', "edit business profile");
  await checkLayout("edit business profile");
  await click("[data-employer-action=back]");
  assert.equal(await evaluate('document.querySelector("#employerDialog").open'), false, "Profile back returns to full-screen account.");
  await menuAction("data-employer-action", "edit");
  await until('!document.querySelector("#employerDialog").open && !document.querySelector("#post").hidden && !document.querySelector("#form").hidden', "job edit");
  await fill("[name=salary_h]", "260");
  await fill("textarea[name=description]", `${marker} edited job for experienced cafe staff.`);
  await fill("[name=category]", "other");
  await fill("[name=job_other]", "Dining captain & barista");
  await click("#jobOtherRow + .bilingual-add");
  await fill("#job_other-translation", "كابتن صالة وباريستا");
  await fill("#description-translation", "فرصة عمل محدثة لموظف مقهى ذي خبرة.");
  await checkLayout("bilingual employer custom title and note");
  await click("#submitBtn");
  await until('!document.querySelector("#done").hidden', "job updated");
  const bilingualJob=(await pool.query("select id,title_en,title_ar,note_en,note_ar from ads where id=$1",[designJobId])).rows[0];
  assert.equal(bilingualJob.title_en,"Dining captain & barista");
  assert.equal(bilingualJob.title_ar,"كابتن صالة وباريستا");
  assert.equal(bilingualJob.note_ar,"فرصة عمل محدثة لموظف مقهى ذي خبرة.");
  await click("#manageAds");
  await until('!document.querySelector("#myBusiness").hidden && document.querySelector("[data-employer-action=remove][data-ad-id]")', "job manager");
  await menuAction("data-employer-action", "renew");
  await wait(300);
  await checkRemovalRecovery("data-employer-action","#myBusiness .account-error");
  await menuAction("data-employer-action", "remove");
  await until('!document.querySelector("[data-employer-action=remove][data-ad-id]")', "job removed");
  await checkSignedInJobActions(true);
  await click("[data-employer-action=logout]");
  await until('document.querySelector("#accountBtn").textContent === "Sign in"', "employer logout");
  await click("#accountBtn");
  await until('document.querySelector("#employerDialog").open && document.querySelector("[data-employer-form=identity]")?.getClientRects().length', "header sign-in");
  await fill("[data-employer-form=identity] [name=method]", "phone");
  await fill("[data-employer-form=identity] [name=phone]", phones[2].slice(3));
  await click("[data-employer-form=identity] [type=submit]");
  await until('document.querySelector("[data-employer-form=code]")', "header sign-in code");
  await fill("[name=code]", "000000");
  await click("[data-employer-form=code] [type=submit]");
  await until('!document.querySelector("#myAds").hidden && !document.querySelector("#employerDialog").open', "header sign-in without a profile");
  await checkSignedInJobActions(false);
  await click("#workerLogout");
  await until('document.querySelector("#accountBtn").textContent === "Sign in"', "header account logout");
  assert.deepEqual(exceptions, [], "No browser exceptions");
  console.log("PASS employer OTP, required profile, publish/edit/renew/remove, signed-in job CTAs on both tabs and account pages, EN/AR empty states, profile gating and logout; existing worker creation is unchanged.");
} finally {
  appServer.kill("SIGTERM");
  socket?.close();
  browser.kill("SIGTERM");
  await wait(300);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
  await pool.query("delete from ads where whatsapp = any($1::text[]) and description like $2", [phones, `${marker}%`]);
  await pool.query("delete from accounts where phone = any($1::text[])", [phones]);
  await pool.query("delete from businesses where phone = any($1::text[])", [phones]);
  await pool.query("delete from employer_sessions where phone = any($1::text[])", [phones]);
  await pool.query("delete from employer_otp_challenges where phone = any($1::text[])", [phones]);
  await pool.end();
}
