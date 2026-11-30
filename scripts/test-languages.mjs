import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ALL_LANGS, LANGS, normalizeLanguage } from "../public/config.js";
import { STRINGS } from "../public/i18n.js";
import { EMPLOYER_STRINGS } from "../public/employer-i18n.js";
import { LAUNCH_STRINGS } from "../public/launch-i18n.js";
import { pageLanguage, languageNavigation } from "../server/ad-presentation.js";
import { launchBrowser } from "./test-browser.mjs";

for (const { code } of ALL_LANGS) {
  for (const dictionary of [STRINGS, EMPLOYER_STRINGS, LAUNCH_STRINGS]) assert.ok(dictionary[code]);
}
const source = await readFile(new URL("../public/config.js", import.meta.url), "utf8");
for (const enabled of [false, true]) {
  const alternate = source.replace(/(export const ENABLE_EXTRA_LANGUAGES = )(?:true|false);/, `$1${enabled};`);
  const config = await import(`data:text/javascript,${encodeURIComponent(alternate)}`);
  assert.deepEqual(config.LANGS.map(item => item.code), enabled ? ["en", "ar", "ur", "tl"] : ["en", "ar"]);
  assert.equal(config.normalizeLanguage("ur", "ar"), enabled ? "ur" : "en");
  assert.equal(config.normalizeLanguage("fil", "ar"), enabled ? "tl" : "en");
}
const disabled = ["ur", "tl", "fil"].filter(code => normalizeLanguage(code) === "en");
for (const code of disabled) {
  assert.equal(pageLanguage({ url: `/?lang=${code}` }, "ar"), "en");
  assert.equal(pageLanguage({ url: "/" }, code), "en");
}
assert.equal(pageLanguage({ url: "/?lang=ar" }), "ar");
for (const path of ["/", "/a/test", "/b/test"]) {
  const links = languageNavigation(path, "ar");
  for (const { code } of LANGS) assert.ok(links.includes(`?lang=${code}`));
  for (const code of disabled) assert.ok(!links.includes(`?lang=${code}`));
}

const origin = process.env.TEST_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}`;
for (const path of ["/", "/index.html", "/privacy", "/admin", "/a/sample-job-01", "/a/sample-worker-01", "/b/missing-language-test"]) {
  const baseline = await fetch(`${origin}${path}?lang=en`);
  for (const code of disabled) {
    const response = await fetch(`${origin}${path}?lang=${code}`);
    assert.equal(response.status, baseline.status, "A disabled locale must not change whether a resource exists.");
    const html = await response.text();
    assert.match(html, /<html lang="en" dir="ltr">/);
    assert.doesNotMatch(html, /(?:[?&]lang=|hreflang=")(?:ur|tl|fil)(?:[&"]|$)/);
  }
}
const sitemap = await fetch(`${origin}/sitemap.xml`).then(response => response.text());
assert.doesNotMatch(sitemap, /(?:lang=|hreflang=")(?:ur|tl|fil)(?:[<&"]|$)/);
const configResponse = await fetch(`${origin}/config.js?v=languages-1`);
assert.equal(configResponse.headers.get("cache-control"), "no-cache", "Changing the one setting must not leave an immutable cached language list.");

const browser = await launchBrowser("generated-artifacts/language-check");
try {
  await browser.send("Page.addScriptToEvaluateOnNewDocument", { source:
    'localStorage.setItem("sk-lang",new URL(location.href).searchParams.get("saved")||"ar");' });
  for (const path of ["/", "/admin"]) {
    for (const code of disabled) {
      await browser.navigate(`${origin}${path}?lang=${code}`);
      await browser.until(`document.querySelector("#lang")?.options.length===${LANGS.length}`, "enabled language switcher");
      assert.equal(await browser.evaluate("document.documentElement.lang"), "en");
      assert.deepEqual(await browser.evaluate('[...document.querySelector("#lang").options].map(option=>option.value)'), LANGS.map(item => item.code));
    }
  }
  for (const code of disabled) {
    await browser.navigate(`${origin}/?saved=${code}`);
    await browser.until(`document.querySelector("#lang")?.options.length===${LANGS.length}`, "saved locale fallback");
    assert.equal(await browser.evaluate("document.documentElement.lang"), "en");
  }
  await browser.navigate(`${origin}/?lang=ar`);
  await browser.until('document.querySelector("#lang")?.value==="ar"', "Arabic");
  assert.equal(await browser.evaluate("document.documentElement.dir"), "rtl");
  assert.deepEqual(browser.errors, []);
  assert.deepEqual(browser.cspErrors, []);
} finally { await browser.close(); }
console.log("PASS enabled locale lists, retained translations, one-setting restoration, legacy links/saved preferences, Arabic RTL, sitemap and revalidated configuration.");
