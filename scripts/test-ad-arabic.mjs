// Read-only localization checks: no OTPs, database writes or provider calls.
import assert from "node:assert/strict";
import { CATEGORIES, AREAS } from "../public/config.js";
import { STRINGS } from "../public/i18n.js";
import { SPOKEN_LANGUAGES, workerProfileFacts } from "../public/worker-fields.js";
import { renderAdTicket } from "../public/brand.js";
import { localizedAdTitle, localizedAdArea, adPostedTime, adPageMetadata } from "../public/ad-labels.js";
import { adCard } from "../server/ad-presentation.js";
import { SAMPLE_ADS } from "../public/sample.js";
import { launchBrowser } from "./test-browser.mjs";

const forbidden = [...new Set([
  ...Object.values(STRINGS.en.cats), ...CATEGORIES.flatMap(category => category.titles || []),
  ...AREAS, ...SPOKEN_LANGUAGES.map(language => language.en),
  ...Object.values(STRINGS.en.benefits), ...Object.values(STRINGS.en.transferBadge),
  "Salary not specified", "KD / month", "Age", "years’ experience", "years' experience",
  "Sample ad — not a real opening", "Message on WhatsApp", STRINGS.en.waHiring,
  STRINGS.en.waSeeking, STRINGS.en.report, STRINGS.en.backToList, "1 hr ago"
])];
function noEnglish(text, context) {
  for (const label of forbidden) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.doesNotMatch(text, new RegExp(`(?<![A-Za-z])${escaped}(?![A-Za-z])`, "i"), `${context}: English label "${label}"`);
  }
}
const text = html => html.replace(/<[^>]*>/g, " ");
const base = {
  id: "11111111-1111-4111-8111-111111111111", kind: "seeking", category: "kitchen",
  job_title: "Cook", job_title_custom: false, poster_name: "اسم تجريبي", area: "Kuwait City",
  salary: null, description: "لدي خبرة في المطبخ وأستطيع البدء قريباً.", benefits: [],
  experience_band: "5+", languages_spoken: SPOKEN_LANGUAGES.map(language => language.code),
  age: 30, can_transfer: "unknown", whatsapp: null,
  created_at: new Date(Date.now() - 3600100).toISOString(), expires_at: "2099-01-01T00:00:00Z"
};
for (const category of CATEGORIES) {
  for (const title of category.titles || []) {
    const ad = { ...base, category: category.key, job_title: title };
    for (const kind of ["hiring", "seeking"]) {
      const row = { ...ad, kind, benefits: kind === "hiring" ? ["accommodation", "transport", "food"] : [] };
      noEnglish(text(renderAdTicket(row, { language: "ar" })), `Shared ${kind} ticket: ${title}`);
      noEnglish(text(adCard(row, { language: "ar", canContact: true })), `SSR ${kind} ad: ${title}`);
      noEnglish(adPageMetadata(row, "ar").title, "Page title");
    }
  }
}
for (const area of AREAS) assert.match(localizedAdArea(area, "ar"), /[\u0600-\u06ff]/);
assert.ok(workerProfileFacts(base, "ar").includes("خبرة +5 سنوات"));
assert.ok(workerProfileFacts(base, "ar")[1].includes("إنجليزي، عربي، هندي"));
assert.equal(adPostedTime(base.created_at, "ar"), "قبل ساعة");
for (const sample of SAMPLE_ADS) {
  noEnglish(localizedAdTitle(sample, "ar"), "Sample title");
  noEnglish(adPageMetadata(sample, "ar").title, "Sample page title");
}
const manual = { ...base, job_title_custom: true, job_title: "Cook", description: "My original English note." };
assert.equal(localizedAdTitle(manual, "ar"), "Cook", "Custom text is not a fixed label.");
assert.ok(adCard(manual, { language: "ar" }).includes(manual.description), "Poster-written notes remain unchanged without an approved translation provider.");

const fixtures = [
  base,
  { ...base, id: "22222222-2222-4222-8222-222222222222", category: "service_crew", job_title: "Waiter", can_transfer: "ready", salary: 220 },
  { ...base, id: "33333333-3333-4333-8333-333333333333", category: "service_crew", job_title: "Captain / head waiter", can_transfer: "needs_release", salary: 300 },
  { ...base, id: "44444444-4444-4444-8444-444444444444", kind: "hiring", salary: 250, benefits: ["accommodation", "transport", "food"], whatsapp: "96500000000" },
  ...SAMPLE_ADS.map(ad => ({ ...ad, poster_name: "نشاط تجريبي", description: "تفاصيل تجريبية." }))
];
const origin = process.env.TEST_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}`;
const browser = await launchBrowser("generated-artifacts/ad-arabic");
const { send, evaluate, navigate, until, fill, click, viewport, inspect } = browser;
try {
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    const rows=${JSON.stringify(fixtures)}, nativeFetch=window.fetch.bind(window);
    window.fetch=(input,options={})=>{
      const url=new URL(typeof input==="string"?input:input.url,location.href);
      const method=(options.method||input.method||"GET").toUpperCase();
      const reply=body=>Promise.resolve(new Response(JSON.stringify(body),{status:200,headers:{"content-type":"application/json"}}));
      if(url.pathname==="/api/ads"&&method==="GET")return reply(rows);
      if(url.pathname==="/api/account/me")return reply({authenticated:false,whatsappLoginEnabled:false,defaultMethod:"email"});
      if(url.pathname.startsWith("/api/")&&!["GET","HEAD"].includes(method))throw new Error("Localization checks must not mutate data");
      return nativeFetch(input,options);
    };
  })()` });
  for (const width of [375, 390, 1280]) {
    await viewport(width);
    for (const tab of ["workers", "jobs"]) {
      await navigate(`${origin}/?lang=en&tab=${tab}`);
      await until('!!document.querySelector("#list .salary-ticket")', "ad tickets");
      await fill("#lang", "ar");
      await until('document.documentElement.lang==="ar"', "Arabic switch");
      assert.equal(await evaluate("document.documentElement.dir"), "rtl");
      noEnglish(await evaluate('document.querySelector("#list").innerText'), `${tab} Arabic cards`);
      const id = tab === "workers" ? base.id : fixtures[3].id;
      await click(`[data-id="${id}"]`);
      noEnglish(await evaluate(`document.getElementById("ad-${id}").innerText`), `${tab} expanded card`);
      const share = await evaluate(`document.querySelector('#ad-${id} .acts a[href^="https://wa.me/?"]').href`);
      assert.ok(new URL(share).searchParams.get("text").includes(`?lang=ar`), "Shared ad keeps the viewer's language.");
      await inspect(`Arabic ${tab} expanded card`, "ar", width);
    }
    for (const id of ["sample-job-03", "sample-worker-02"]) {
      await navigate(`${origin}/a/${id}?lang=ar`);
      await until('!!document.querySelector(".ad-page-card")', "SSR ad page");
      const fixed = await evaluate(`[...document.querySelectorAll(".ad-eyebrow,h1,.ad-pay,.listing-chips,.ad-facts,.ad-contact,.back-link,[data-report-ad]")].map(el=>el.innerText).join(" ")`);
      noEnglish(fixed, `SSR ${id} fixed labels`);
      noEnglish(await evaluate("document.title"), "Actual server page title");
      assert.equal(await evaluate("document.documentElement.dir"), "rtl");
      await inspect(`Arabic ${id} page`, "ar", width);
    }
  }
  assert.deepEqual(browser.errors, []);
  assert.deepEqual(browser.cspErrors, []);
  console.log("PASS Arabic fixed labels for every preset/category/area, salary, experience/languages, residency, benefits, relative time, samples, contact/actions and page titles; both tabs, expanded cards and real SSR pages at 375/390/1280px. Original free text preserved. No data writes.");
} finally {
  await browser.close();
}
