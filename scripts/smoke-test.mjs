import assert from "node:assert/strict";
import { LANGS } from "../public/config.js";
import { spawn } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import { mkdtemp, rm, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { STRINGS } from "../public/i18n.js";
import { EMPLOYER_STRINGS } from "../public/employer-i18n.js";
import { PHONE_COUNTRIES, isValidInternationalPhone, normalizeInternationalPhone, normalizePhoneInput } from "../public/phone.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
for (const file of await readdir(resolve(root,"public"),{recursive:true})) {
  if (file.endsWith(".js")) assert.doesNotMatch(await readFile(resolve(root,"public",file),"utf8"),
    /\b(?:confirm|alert|prompt)\s*\(/, `${file} must not use browser-blocking dialogs.`);
}
const LOCALE_NAMES = { en: "English", ar: "Arabic", ur: "Urdu", tl: "Filipino" };

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function expectedPaths(value, prefix) {
  if (!isRecord(value) || Object.keys(value).length === 0) return [prefix];
  return Object.entries(value).flatMap(([key, nested]) =>
    expectedPaths(nested, `${prefix}.${key}`)
  );
}

function missingTranslationKeys(english, locale, prefix = "") {
  const missing = [];

  for (const [key, englishValue] of Object.entries(english)) {
    const path = prefix ? `${prefix}.${key}` : key;
    const hasKey = Object.hasOwn(locale, key);
    const localeValue = hasKey ? locale[key] : undefined;

    if (isRecord(englishValue)) {
      if (!hasKey || !isRecord(localeValue)) {
        missing.push(...expectedPaths(englishValue, path));
      } else {
        missing.push(...missingTranslationKeys(englishValue, localeValue, path));
      }
    } else if (!hasKey) {
      missing.push(path);
    }
  }

  return missing;
}

function assertTranslationsComplete() {
  const issues = Object.entries(LOCALE_NAMES).flatMap(([code, name]) => [
    ...missingTranslationKeys(STRINGS.en, STRINGS[code]).map(key => `${name} (${code}): ${key}`),
    ...missingTranslationKeys(EMPLOYER_STRINGS.en, EMPLOYER_STRINGS[code]).map(key => `Employer ${name} (${code}): ${key}`)
  ]);

  assert.equal(
    issues.length,
    0,
    issues.length ? `Missing translation keys:\n${issues.map(issue => `- ${issue}`).join("\n")}` : undefined
  );
}

function assertPhoneHelpers() {
  assert.equal(PHONE_COUNTRIES.length, 16);
  for (const country of PHONE_COUNTRIES) {
    const valid = `${country.dialCode}${"1".repeat(country.length)}`;
    const invalid = `${country.dialCode}${"1".repeat(country.length - 1)}`;
    assert.equal(isValidInternationalPhone(valid), true, `${country.iso} should accept its configured national length.`);
    assert.equal(isValidInternationalPhone(invalid), false, `${country.iso} should reject the wrong length.`);
  }
  assert.equal(normalizeInternationalPhone("+965 9776 2990"), "96597762990");
  assert.deepEqual(
    normalizePhoneInput("91 09876 543210", "965"),
    {
      country: PHONE_COUNTRIES.find(country => country.iso === "IN"),
      dialCode: "91",
      nationalNumber: "9876543210"
    }
  );
  assert.deepEqual(normalizePhoneInput("965 0 97762990", "965"), {
    country: PHONE_COUNTRIES[0],
    dialCode: "965",
    nationalNumber: "97762990"
  });
  assert.deepEqual(normalizePhoneInput("50012345", "965"), {
    country: PHONE_COUNTRIES[0],
    dialCode: "965",
    nationalNumber: "50012345"
  });
}

async function unusedPort() {
  const server = createNetServer();
  await new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  const address = server.address();
  await new Promise((resolvePromise, reject) => server.close(error => error ? reject(error) : resolvePromise()));
  return address.port;
}

async function waitFor(url, child) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error("The Replit application exited before becoming ready.");
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await delay(100);
  }
  throw new Error("The Replit application did not start in time.");
}

async function connectToBrowser(port, child) {
  const deadline = Date.now() + 10_000;
  let target;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error("Chromium exited before opening its debugging endpoint.");
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (response.ok) {
        target = (await response.json()).find(page => page.type === "page");
        if (target?.webSocketDebuggerUrl) break;
      }
    } catch {}
    await delay(100);
  }
  if (!target?.webSocketDebuggerUrl) throw new Error("Chromium did not open a browser page in time.");

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolvePromise, reject) => {
    socket.addEventListener("open", resolvePromise, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const callbacks = pending.get(message.id);
    if (!callbacks) return;
    pending.delete(message.id);
    if (message.error) callbacks.reject(new Error(message.error.message));
    else callbacks.resolve(message.result);
  });
  return {
    send(method, params = {}) {
      const id = ++nextId;
      return new Promise((resolvePromise, reject) => {
        pending.set(id, { resolve: resolvePromise, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    async evaluate(expression) {
      const response = await this.send("Runtime.evaluate", {
        expression, returnByValue: true, awaitPromise: true
      });
      if (response.exceptionDetails) {
        throw new Error(response.exceptionDetails.text || "Browser evaluation failed.");
      }
      return response.result.value;
    },
    close() { socket.close(); }
  };
}

async function assertMobilePostingForms(origin) {
  const debugPort = await unusedPort();
  const profile = await mkdtemp(`${tmpdir()}/serve-kuwait-smoke-`);
  const browser = spawn("chromium", [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--no-first-run", "--no-default-browser-check",
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${debugPort}`,
    "--remote-allow-origins=*",
    "about:blank"
  ], { stdio: ["ignore", "ignore", "pipe"] });
  let browserOutput = "";
  browser.stderr.on("data", chunk => { browserOutput += chunk.toString(); });
  let client;
  const waitForExit = () => browser.exitCode !== null
    ? Promise.resolve()
    : new Promise(resolvePromise => browser.once("exit", resolvePromise));

  try {
    client = await connectToBrowser(debugPort, browser);
    await client.send("Page.enable");
    await client.send("Runtime.enable");
    await client.send("Network.enable");
    await client.send("Network.setCacheDisabled", { cacheDisabled: true });
    await client.send("DOM.enable");
    await client.send("CSS.enable");
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 375, height: 812, deviceScaleFactor: 1, mobile: true
    });
    await client.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(() => {
        const nativeFetch = window.fetch.bind(window);
        window.__smokeApiWrites = [];
        window.fetch = (input, init = {}) => {
          const url = new URL(typeof input === "string" ? input : input.url, location.href);
          const method = (init.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
          if (url.pathname === "/api/ads" && method === "GET") {
            return Promise.resolve(new Response("[]", { headers: { "content-type": "application/json" } }));
          }
          if (url.pathname === "/api/config" && method === "GET") {
            return Promise.resolve(new Response(JSON.stringify({
              requireVerification: false, verificationReady: false, whatsappNumber: ""
            }), { headers: { "content-type": "application/json" } }));
          }
          if (url.pathname.startsWith("/api/") && method !== "GET" && method !== "HEAD") {
            window.__smokeApiWrites.push(method + " " + url.pathname);
            return Promise.resolve(new Response('{"error":"blocked_by_smoke_test"}', {
              status: 405, headers: { "content-type": "application/json" }
            }));
          }
          return nativeFetch(input, init);
        };
      })();`
    });

    for (const { code } of LANGS) {
      await client.send("Page.navigate", { url: `${origin}/?lang=${code}` });
      const readyDeadline = Date.now() + 10_000;
      let ready = false;
      while (Date.now() < readyDeadline) {
        ready = await client.evaluate(
          "document.readyState === 'complete' && !!document.querySelector('#postBtn')"
        );
        if (ready) break;
        await delay(50);
      }
      assert.equal(ready, true, `${LOCALE_NAMES[code]} page should load in Chromium.`);
      await client.evaluate("document.querySelector('#workerInviteBtn').click()");
      await client.evaluate(`Promise.all([400,500,600].flatMap(weight => [
        document.fonts.load(weight+' 16px "Readex Pro"', 'Serve Kuwait'),
        ...(${["ar", "ur"].includes(code)} ? [document.fonts.load(weight+' 16px "Readex Pro"', 'سيرف الكويت اردو')] : [])
      ])).then(() => document.fonts.ready).then(() => true)`);
      const fontIssues = await client.evaluate(`(() => [...document.body.querySelectorAll("*")]
        .map(el => ({tag:el.tagName,id:el.id,family:getComputedStyle(el).fontFamily,
          weight:getComputedStyle(el).fontWeight,synthesis:getComputedStyle(el).fontSynthesis}))
        .filter(el => !el.family.startsWith('"Readex Pro"') || !["400","500","600"].includes(el.weight) || el.synthesis !== "none"))()`);
      assert.deepEqual(fontIssues, [], `${code}: every element must inherit the brand stack, shipped weights, and no synthesized fonts.`);
      const documentNode = await client.send("DOM.getDocument");
      const wordmark = await client.send("DOM.querySelector", { nodeId: documentNode.root.nodeId, selector: "#wmA" });
      const actualFonts = await client.send("CSS.getPlatformFontsForNode", { nodeId: wordmark.nodeId });
      assert.ok(
        actualFonts.fonts.some(font => font.isCustomFont && /^Readex Pro(?: |$)/.test(font.familyName)),
        `${code}: Readex Pro must actually render, not just appear in CSS. Rendered fonts: ${JSON.stringify(actualFonts.fonts)}`
      );
      const metrics = await client.evaluate(`(() => {
        const form = document.querySelector("#form");
        const controls = [...form.querySelectorAll("input, select, textarea, button")]
          .filter(element => element.getClientRects().length > 0);
        return {
          lang: document.documentElement.lang,
          dir: document.documentElement.dir,
          formHidden: form.hidden || getComputedStyle(form).display === "none",
          formWidth: form.getBoundingClientRect().width,
          viewportWidth: document.documentElement.clientWidth,
          pageWidth: document.documentElement.scrollWidth,
          controls: controls.map(element => {
            const rect = element.getBoundingClientRect();
            return { name: element.name || element.id || element.type, left: rect.left, right: rect.right };
          }),
          writeAttempts: window.__smokeApiWrites
        };
      })()`);

      assert.equal(metrics.lang, code, `${LOCALE_NAMES[code]} document language should be set.`);
      assert.equal(metrics.dir, ["ar", "ur"].includes(code) ? "rtl" : "ltr", `${LOCALE_NAMES[code]} document should use the correct text direction.`);
      assert.equal(metrics.formHidden, false, `${LOCALE_NAMES[code]} posting form should be visible.`);
      assert.ok(metrics.formWidth > 0, `${LOCALE_NAMES[code]} posting form should have a visible layout.`);
      assert.ok(metrics.controls.length >= 8, `${LOCALE_NAMES[code]} form controls should be rendered.`);
      assert.ok(metrics.pageWidth <= metrics.viewportWidth,
        `${LOCALE_NAMES[code]} page should not overflow the ${metrics.viewportWidth}px phone viewport.`);
      for (const control of metrics.controls) {
        assert.ok(control.left >= -1 && control.right <= metrics.viewportWidth + 1,
          `${LOCALE_NAMES[code]} control ${control.name} should fit within the phone viewport.`);
      }
      assert.deepEqual(metrics.writeAttempts, [],
        `${LOCALE_NAMES[code]} layout check must not submit or write to an API.`);
      console.log(`PASS ${LOCALE_NAMES[code] || code} loads real Readex Pro and fits a 375px phone viewport without API writes.`);
    }
  } catch (error) {
    if (browserOutput) error.message += `\nChromium output:\n${browserOutput}`;
    throw error;
  } finally {
    if (client) {
      try { await client.send("Browser.close"); } catch {}
      client.close();
    }
    if (browser.exitCode === null) {
      const exited = new Promise(resolvePromise => browser.once("exit", resolvePromise));
      const graceful = await Promise.race([exited.then(() => true), delay(2_000).then(() => false)]);
      if (!graceful && browser.exitCode === null) {
        browser.kill("SIGTERM");
        const terminated = await Promise.race([waitForExit().then(() => true), delay(2_000).then(() => false)]);
        if (!terminated && browser.exitCode === null) {
          browser.kill("SIGKILL");
          await Promise.race([waitForExit(), delay(2_000)]);
        }
      }
    }
    await rm(profile, { recursive: true, force: true });
  }
}

async function main() {
  assertTranslationsComplete();
  assertPhoneHelpers();
  const port = await unusedPort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server/index.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk.toString(); });
  child.stderr.on("data", chunk => { output += chunk.toString(); });

  try {
    await waitFor(`${origin}/health`, child);

    const home = await fetch(origin);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /<title>Serve Kuwait · [^<]+<\/title>/);
    assert.match(html, /id="lang"/);
    assert.match(html, /<dialog id="employerDialog"/);
    assert.doesNotMatch(html, /id="employerBtn"/);

    for (const asset of ["/styles.css", "/app.js", "/i18n.js", "/config.js", "/phone.js", "/assets/dome-s-mark.svg"]) {
      const response = await fetch(`${origin}${asset}`);
      assert.equal(response.status, 200, `${asset} should be served.`);
    }

    await assertMobilePostingForms(origin);

    const [health, listings, account] = await Promise.all([
      fetch(`${origin}/health`).then(response => response.json()),
      fetch(`${origin}/api/ads`).then(response => response.json()),
      fetch(`${origin}/api/account/me`).then(response => response.json())
    ]);
    assert.equal(health.ok, true);
    assert.ok(Array.isArray(listings));
    assert.equal(typeof account.authenticated, "boolean");
    for (const listing of listings) {
      for (const privateColumn of ["delete_token", "verify_code", "verified_at"]) {
        assert.equal(Object.hasOwn(listing, privateColumn), false, `${privateColumn} must not be public.`);
      }
    }

    const sitemap = await fetch(`${origin}/sitemap.xml`);
    assert.equal(sitemap.status, 200);
    assert.match(await sitemap.text(), /<urlset/);

    const missingAd = await fetch(`${origin}/a/00000000-0000-0000-0000-000000000001`);
    assert.equal(missingAd.status, 404);
    assert.match(missingAd.headers.get("cache-control"), /must-revalidate/);
    assert.match(await missingAd.text(), /name="robots" content="noindex"/);

    const blockedPost = await fetch(`${origin}/api/ads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "seeking", lang: "en", category: "other", job_title: "delivery driver",
        area: "Salmiya", description: "I am looking for a suitable job.",
        poster_name: "Test person", whatsapp: "91234567", age: 30,
        can_transfer: "ready", in_kuwait: true
      })
    });
    assert.equal(blockedPost.status, 403, "Mutating requests without a CSRF token must be rejected before posting.");
    assert.equal((await blockedPost.json()).error, "csrf_invalid");

    const visibleFiles = await Promise.all(["/app.js", "/config.js", "/index.html"].map(path =>
      fetch(`${origin}${path}`).then(response => response.text())
    ));
    assert.ok(visibleFiles.every(source => !/supabase\.co|SUPABASE_KEY|SUPABASE_URL/i.test(source)),
      "The public app must not contain Supabase runtime configuration.");
    console.log("PASS Replit server, static assets, private API responses, job pages, sitemap, and safety validation.");
  } finally {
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

main().catch(error => {
  console.error(`FAIL ${error.stack || error.message}`);
  process.exitCode = 1;
});
