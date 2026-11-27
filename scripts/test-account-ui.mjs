// Opt-in development browser regression. Requires running preview, Chromium, and fixed test OTP.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { randomInt, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import pg from "pg";

if (!process.env.REPLIT_DEV_DOMAIN) throw new Error("Run against a Replit development preview.");
const origin = `https://${process.env.REPLIT_DEV_DOMAIN}`;
const config = await fetch(`${origin}/api/account/me`).then(r => r.json());
assert.equal(config.devFixedOtp, true, "Refuse real WhatsApp delivery: fixed development OTP must be active.");
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const expectedOid = process.env.REPLIT_DEV_DATABASE_OID;
assert.match(expectedOid || "", /^\d+$/, "Set the confirmed development database OID.");
const target = await pool.query("select oid::text from pg_database where datname = current_database()");
assert.equal(target.rows[0].oid, expectedOid, "Refuse a database other than the confirmed development database.");
const marker = `UI TEST ${randomUUID().slice(0, 8)}`;
const phones = [0, 1, 2].map(() => `9651${randomInt(1_000_000, 9_999_999)}`);
const profile = await mkdtemp(`${tmpdir()}/account-ui-`);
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
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
  return response.result.value;
}
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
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
async function checkLayout(label) {
  for (const language of ["en", "ar", "ur", "tl"]) {
    await fill("#lang", language);
    await wait(60);
    const overflow = await evaluate(`(() => {
      const width = document.documentElement.clientWidth;
      const selector = "header button, header select, header .logo, #post input, #post select, #post textarea, #post button, #myAds button, #myAds a, #employerDialog input, #employerDialog select, #employerDialog textarea, #employerDialog button";
      return [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length > 0)
        .map(el => ({ name: el.id || el.name || el.textContent.slice(0, 20),
          left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right,
          clipped: el.tagName !== "SELECT" && el.tagName !== "INPUT" && el.scrollWidth > el.clientWidth + 2 }))
        .filter(el => el.left < -1 || el.right > width + 1 || el.clipped);
    })()`);
    assert.deepEqual(overflow, [], `${label}: ${language} must fit at 375px.`);
  }
  await fill("#lang", "en");
  console.log(`PASS 375px, four languages: ${label}`);
}

try {
  await connect();
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await send("Page.navigate", { url: `${origin}/?lang=en` });
  await until('document.querySelector("#postBtn")?.textContent.includes("looking")', "home loaded");
  await checkLayout("home and header");
  await click("#postBtn");
  for (const [name, value] of Object.entries({
    category: "cafe", job_title: "Barista", area: "Salmiya",
    description: `${marker} worker with cafe experience in Kuwait.`,
    poster_name: "Test Worker", age: "30", salary_s: "220"
  })) await fill(`[name=${name}]`, value);
  await click('[name=can_transfer][value=ready]');
  await click("[name=inKuwait]");
  await click("#submitBtn");
  await until('!document.querySelector("#workerInlineAuth").hidden', "inline sign-in");
  await checkLayout("worker form and inline sign-in");
  await fill("#workerLoginPhone", phones[0].slice(3));
  await click("#workerSendCode");
  await until('!document.querySelector("#workerCodeStep").hidden', "inline code");
  await fill("#workerLoginCode", "000000");
  await click("#workerVerifyPublish");
  await until('!document.querySelector("#done").hidden', "worker published");
  assert.equal(await evaluate('document.querySelector("#accountBtn").textContent'), "My account");
  assert.equal(await evaluate('!!document.querySelector("#removeUrl,#copyLink,#sendToMe,#verify")'), false);
  await checkLayout("live confirmation");
  await click("#manageAds");
  await until('!document.querySelector("#myAds").hidden && document.querySelector("[data-my-ad-action=edit]")', "My ads");
  await checkLayout("My ads");
  await click("[data-my-ad-action=edit]");
  await until('!document.querySelector("#form").hidden', "worker edit");
  assert.equal(await evaluate('document.querySelector("[name=salary_s]").value'), "220");
  await fill("[name=salary_s]", "230");
  await fill("textarea[name=description]", `${marker} edited worker with more cafe experience.`);
  await click("#submitBtn");
  await until('!document.querySelector("#done").hidden', "worker updated");
  assert.equal(await evaluate('document.querySelector("#done h2").textContent'), "Your ad has been updated");
  await click("#manageAds");
  await until('document.querySelector("[data-my-ad-action=renew]")', "worker manager");
  await click("[data-my-ad-action=renew]");
  await wait(300);
  await evaluate("window.confirm = () => true");
  await click("[data-my-ad-action=remove]");
  await until('!document.querySelector("[data-my-ad-action=edit]")', "worker removed");
  await click("#workerLogout");
  await until('document.querySelector("#accountBtn").textContent === "Sign in"', "worker logout");
  console.log("PASS worker inline OTP, publish, edit, renew, remove, logout.");

  await click("#roleWorker");
  await click("#postBtn");
  await until('document.querySelector("[data-employer-form=phone]")', "login modal");
  await checkLayout("sign-in modal");
  await fill("[data-employer-form=phone] [name=phone]", phones[1].slice(3));
  await click("[data-employer-form=phone] [type=submit]");
  await until('document.querySelector("[data-employer-form=code]")', "code modal");
  await fill("[name=code]", "000000");
  await click("[data-employer-form=code] [type=submit]");
  await until('document.querySelector("[data-employer-form=profile]")', "required profile");
  await checkLayout("business profile");
  await fill("[data-employer-form=profile] [name=name]", `${marker} Cafe`);
  await fill("[data-employer-form=profile] [name=area]", "Salmiya");
  await fill("[data-employer-form=profile] [name=about]", "Test cafe business in Kuwait.");
  await click("[data-employer-form=profile] [type=submit]");
  await until('!document.querySelector("#post").hidden && !document.querySelector("#form").hidden && !document.querySelector("#employerDialog").open', "profile to job form");
  await checkLayout("job posting form");
  await fill("[name=category]", "cafe");
  await fill("[name=job_title]", "Barista");
  await fill("[name=salary_h]", "250");
  await fill("textarea[name=description]", `${marker} hiring experienced barista for a cafe.`);
  await click("[name=isBusiness]");
  await click("[name=noFees]");
  await click("#submitBtn");
  await until('!document.querySelector("#done").hidden', "employer published");
  await click("#manageAds");
  await until('document.querySelector("[data-employer-action=edit][data-ad-id]")', "My business");
  await checkLayout("My business");
  await click("[data-employer-action=edit][data-ad-id]");
  await until('!document.querySelector("#employerDialog").open && !document.querySelector("#form").hidden', "job edit");
  await fill("[name=salary_h]", "260");
  await fill("textarea[name=description]", `${marker} edited job for experienced cafe staff.`);
  await click("#submitBtn");
  await until('!document.querySelector("#done").hidden', "job updated");
  await click("#manageAds");
  await until('document.querySelector("[data-employer-action=remove][data-ad-id]")', "job manager");
  await click("[data-employer-action=renew]");
  await wait(300);
  await click("[data-employer-action=remove]");
  await until('!document.querySelector("[data-employer-action=remove][data-ad-id]")', "job removed");
  await click("[data-employer-action=logout]");
  await until('document.querySelector("#accountBtn").textContent === "Sign in"', "employer logout");
  await click("#accountBtn");
  await until('document.querySelector("[data-employer-form=phone]")', "header sign-in");
  await fill("[data-employer-form=phone] [name=phone]", phones[2].slice(3));
  await click("[data-employer-form=phone] [type=submit]");
  await until('document.querySelector("[data-employer-form=code]")', "header sign-in code");
  await fill("[name=code]", "000000");
  await click("[data-employer-form=code] [type=submit]");
  await until('!document.querySelector("#myAds").hidden && !document.querySelector("#employerDialog").open', "header sign-in without a profile");
  await click("#workerLogout");
  await until('document.querySelector("#accountBtn").textContent === "Sign in"', "header account logout");
  assert.deepEqual(exceptions, [], "No browser exceptions");
  console.log("PASS employer OTP, required profile, publish, edit, renew, remove, logout; header worker sign-in needs no profile.");
} finally {
  socket?.close();
  browser.kill("SIGTERM");
  await wait(300);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
  await pool.query("delete from ads where whatsapp = any($1::text[]) and description like $2", [phones, `${marker}%`]);
  await pool.query("delete from businesses where phone = any($1::text[])", [phones]);
  await pool.query("delete from employer_sessions where phone = any($1::text[])", [phones]);
  await pool.query("delete from employer_otp_challenges where phone = any($1::text[])", [phones]);
  await pool.end();
}
