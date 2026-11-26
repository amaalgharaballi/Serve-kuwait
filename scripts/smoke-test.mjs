import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { STRINGS } from "../public/i18n.js";
import { EMPLOYER_STRINGS } from "../public/employer-i18n.js";
import { PHONE_COUNTRIES, isValidInternationalPhone, normalizeInternationalPhone, normalizePhoneInput } from "../public/phone.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const LOCALE_NAMES = { ar: "Arabic", ur: "Urdu", tl: "Filipino" };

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
    assert.match(html, /<title>Serve Kuwait<\/title>/);
    assert.match(html, /id="lang"/);
    assert.match(html, /<dialog id="employerDialog"/);
    assert.doesNotMatch(html, /id="employerBtn"/);

    for (const asset of ["/styles.css", "/app.js", "/i18n.js", "/config.js", "/phone.js", "/assets/dome-s-mark.svg"]) {
      const response = await fetch(`${origin}${asset}`);
      assert.equal(response.status, 200, `${asset} should be served.`);
    }

    const [health, listings, config] = await Promise.all([
      fetch(`${origin}/health`).then(response => response.json()),
      fetch(`${origin}/api/ads`).then(response => response.json()),
      fetch(`${origin}/api/config`).then(response => response.json())
    ]);
    assert.equal(health.ok, true);
    assert.ok(Array.isArray(listings));
    assert.equal(typeof config.requireVerification, "boolean");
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
    assert.equal(blockedPost.status, 400);
    assert.equal((await blockedPost.json()).error, "eScope");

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
