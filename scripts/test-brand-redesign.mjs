// Read-only visual/interaction regression. All API mutations are intercepted.
import assert from "node:assert/strict";
import { LANGS } from "../public/config.js";
import { readFile } from "node:fs/promises";
import { launchBrowser } from "./test-browser.mjs";
import { assertBrandPage } from "./brand-browser-assertions.mjs";
import { adCard, detailPage } from "../server/ad-presentation.js";
import { renderAdTicket } from "../public/brand.js";

const origin = process.env.TEST_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}`;
const categories = ["cafe", "kitchen", "cleaning", "salon", "shop_sales", "service_crew", "other"];
const wave = await readFile(new URL("../public/assets/dome-wave-tile.svg", import.meta.url), "utf8");
assert.match(wave, /viewBox="0 0 64 44"/);
assert.equal([...wave.matchAll(/<path\b/g)].length, 2, "A tile must have only one up/down dome pair.");
assert.match(wave, /M0 22a16 16 0 0 1 32 0z/);
assert.match(wave, /M32 22a16 16 0 0 0 32 0z/);
const fixtureId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const fixture = {
  id: fixtureId, kind: "hiring", category: "cafe", job_title: "Barista", title: "Barista",
  poster_name: "Brand fixture cafe", area: "Salmiya", salary: 240, benefits: ["food"],
  description: "Presentation-only test fixture.", created_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 86400000).toISOString(), whatsapp: "96510000001"
};
const fixtureAds = categories.flatMap((category, index) => ["hiring", "seeking"].map((kind, kindIndex) => ({
  ...fixture, id: index === 0 && kindIndex === 0 ? fixtureId :
    `aaaaaaaa-aaaa-4aaa-8aaa-${String(index * 2 + kindIndex + 1).padStart(12, "0")}`,
  category, kind, whatsapp: kind === "seeking" ? null : fixture.whatsapp
})));

for (const { code: language } of LANGS) {
  const worker = adCard({ ...fixture, kind: "seeking" }, { language, canContact: false });
  assert.ok(!worker.includes(fixture.whatsapp), "Worker tickets must not leak contact numbers.");
  assert.match(worker, /<h1(?:\s|>)/, "Detail tickets need a semantic title.");
  const poisoned = renderAdTicket({ ...fixture, poster_name: '<script>alert("test")</script>' });
  assert.ok(!poisoned.includes("<script>"), "Ticket content must remain escaped.");
  const page = await detailPage({ title: "Brand fixture", description: "Read-only fixture",
    language, url: "https://servekuwait.com/a/brand-fixture", index: false,
    body: adCard(fixture, { language, canContact: true }),
    businessLink: '<a href="/b/brand-fixture">Brand fixture business</a>'
  }).text();
  const articleStart = page.indexOf('<article class="ad-page-card');
  const articleEnd = page.indexOf("</article>", articleStart);
  const business = page.indexOf('href="/b/brand-fixture"');
  assert.ok(business > articleStart && business < articleEnd, "The business link belongs inside its ticket.");
}

function luminance(hex) {
  const values = hex.match(/\w\w/g).map(value => parseInt(value, 16) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return values[0] * .2126 + values[1] * .7152 + values[2] * .0722;
}
for (const [front, back] of [["FFFFFF", "0E4C92"], ["14213D", "F2B33D"], ["5A6478", "F7F5F0"]]) {
  const values = [luminance(front), luminance(back)].sort((a, b) => b - a);
  assert.ok((values[0] + .05) / (values[1] + .05) >= 4.5, "Brand text pairs must pass WCAG AA.");
}

const browser = await launchBrowser("generated-artifacts/brand-check");
try {
  const { send, evaluate, navigate, until, fill, click, inspect, viewport } = browser;
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    const nativeFetch=window.fetch.bind(window), fixtures=${JSON.stringify(fixtureAds)};
    window.__brandWrites=[];
    window.fetch=(input, options={})=>{
      const url=new URL(typeof input==="string"?input:input.url,location.href);
      const method=(options.method||input.method||"GET").toUpperCase();
      if(url.pathname==="/api/ads"&&method==="GET")return Promise.resolve(new Response(JSON.stringify(fixtures),{headers:{"content-type":"application/json"}}));
      if(url.pathname.startsWith("/api/")&&!["GET","HEAD"].includes(method)){
        window.__brandWrites.push({method,path:url.pathname,csrf:!!new Headers(options.headers).get("X-CSRF-Token")});
        return Promise.resolve(new Response('{"reported":true}',{status:201,headers:{"content-type":"application/json"}}));
      }
      return nativeFetch(input,options);
    };
  })();` });

  for (const width of [375, 1280]) {
    await viewport(width);
    for (const { code: language } of LANGS) {
      await navigate(`${origin}/?lang=${language}`);
      await until('document.querySelector("#roleWorker")?.getAttribute("aria-pressed")==="true" && !!document.querySelector("#list [data-id]")', "Workers default");
      assert.equal(await evaluate('document.querySelector(".roles button").id'),"roleWorker");
      if (width === 375) {
        for (const [link, expected] of [
          ["?tab=jobs","roleJob"], ["?kind=hiring","roleJob"], ["?tab=workers","roleWorker"],
          [`?tab=workers#ad-${fixtureId}`,"roleJob"],
          [`?tab=jobs#ad-${fixtureAds.find(ad=>ad.kind==="seeking").id}`,"roleWorker"]
        ]) {
          await navigate(`${origin}/${link.replace("?",`?lang=${language}&`)}`);
          await until(`document.querySelector("#${expected}")?.getAttribute("aria-pressed")==="true" && !!document.querySelector("#list [data-id]")`,"explicit tab or ad link");
          if(link.includes("#ad-")) await until(`!!document.querySelector('#ad-${link.split("#ad-")[1]} .detail')`,"linked ad expanded");
        }
      }
      await click("#roleJob");
      await until(`!!document.querySelector('[data-id="${fixtureId}"]')`, "fixture listings");
      await inspect("brand home", language, width);
      const sizing = await evaluate(`({
        hero:parseFloat(getComputedStyle(document.querySelector(".hero-title")).fontSize),
        pay:parseFloat(getComputedStyle(document.querySelector(".ticket-pay strong")).fontSize),
        title:parseFloat(getComputedStyle(document.querySelector(".ticket-copy strong")).fontSize),
        chipIcon:document.querySelector(".category-chip svg").getBoundingClientRect().width
      })`);
      assert.ok(sizing.hero >= (width === 375 ? 44 : 64));
      assert.ok(sizing.pay >= 32); assert.ok(sizing.title >= 18); assert.equal(sizing.chipIcon, width === 375 ? 18 : 24);
      for (const category of categories) {
        await click(`[data-category="${category}"]`);
        assert.equal(await evaluate('document.querySelector("#catFilter").value'), category);
        assert.equal(await evaluate('document.querySelectorAll("#list .ad").length'), 1);
        assert.equal(await evaluate(`getComputedStyle(document.querySelector('.category-chip[aria-pressed="true"]')).backgroundColor`), "rgb(20, 33, 61)");
      }
      await click("#clear");
      await fill("#q", "does-not-match-any-fixture");
      assert.equal(await evaluate('document.querySelectorAll("#list .ad").length'), 0);
      await click("#clear");
      assert.equal(await evaluate('document.querySelectorAll("#list .ad").length'), categories.length);
      await click("#roleWorker");
      await until('document.querySelector("#roleWorker").getAttribute("aria-pressed")==="true"', "worker tab");
      await inspect("brand workers", language, width);
      if (width === 375) {
        for (const tab of ["#roleJob","#roleWorker"]) {
        await click(tab);
        const layout = await evaluate(`(() => {
          const strip=document.querySelector("#categoryChips"), bounds=strip.getBoundingClientRect();
          const chips=[...strip.querySelectorAll("button")], rects=chips.map(chip=>chip.getBoundingClientRect());
          return {count:chips.length,rows:new Set(rects.map(rect=>Math.round(rect.top))).size,
            fits:strip.scrollWidth<=strip.clientWidth+1&&rects.every(rect=>rect.left>=bounds.left-1&&rect.right<=bounds.right+1&&rect.height>=44),
            overflow:getComputedStyle(strip).overflowX};
        })()`);
        assert.equal(layout.count,8);assert.equal(layout.rows,2);
        assert.equal(layout.fits,true);assert.equal(layout.overflow,"visible");
        }
      }
      const heading = await evaluate('document.querySelector("#browse .bilingual-heading").textContent');
      assert.ok(heading.includes("Workers") && heading.includes("عمال"));
      assert.deepEqual(await evaluate("window.__brandWrites"), [], "Browsing/filtering must not send messages or mutate ads.");
    }
  }
  await navigate(`${origin}/?lang=en&report=${fixtureId}`);
  await until(`!!document.querySelector('[data-id="${fixtureAds.find(ad=>ad.kind==="seeking").id}"]')`, "report-link navigation");
  assert.deepEqual(await evaluate("window.__brandWrites"), [], "A GET URL must never automatically report an ad.");
  assert.equal(await evaluate(`(async()=>{
    const {triggerDomeSuccess}=await import("/page-behavior.js?v=brand-2");
    const dialog=document.createElement("dialog");document.body.append(dialog);dialog.showModal();
    triggerDomeSuccess();
    const inside=!!dialog.querySelector(".dome-success-burst");
    dialog.close();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const returned=!!document.body.querySelector(":scope > .dome-success-burst");
    dialog.remove();document.querySelector(".dome-success-burst")?.remove();
    return inside&&returned;
  })()`), true, "The success domes must remain visible above the sign-in dialog and after it closes.");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await assertBrandPage(evaluate, "reduced-motion home");
  assert.equal(await evaluate(`(async()=>{
    const {triggerDomeSuccess}=await import("/page-behavior.js?v=brand-2");
    triggerDomeSuccess();return document.querySelectorAll(".dome-success-burst").length;
  })()`), 0, "Reduced motion must disable success bursts.");
  await send("Emulation.setEmulatedMedia", { features: [] });
  for (const path of ["/privacy", "/missing-brand-page", "/a/sample-job-01", "/a/sample-worker-01"]) {
    const response = await fetch(`${origin}${path}`);
    if (path.startsWith("/a/sample-") && response.status === 404) continue; // Samples may be disabled; account journeys create real fixtures.
    for (const width of [375, 1280]) {
      await viewport(width);
      for (const { code: language } of LANGS) {
        await navigate(`${origin}${path}?lang=${language}`);
        await inspect(path, language, width);
      }
    }
  }
  assert.deepEqual(browser.errors, []);
  assert.deepEqual(browser.cspErrors, []);
  console.log("PASS brand palette/contrast, shared bands/trust/footer, tickets, privacy, category chips/search, bilingual RTL, reduced motion and read-only public screens in enabled languages at 375px/desktop.");
} finally { await browser.close(); }
