import assert from "node:assert/strict";
import { ALL_LANGS, normalizeLanguage } from "../public/config.js";
import { readFile } from "node:fs/promises";
import { BRAND_STYLESHEET, brandFontUrls } from "../public/font-assets.js";
import { detailPage } from "../server/ad-presentation.js";
import { createEmployerService } from "../server/employers.js";

function assertFontHead(html, label) {
  const head = html.match(/<head>([\s\S]*?)<\/head>/i)?.[1];
  assert.ok(head, `${label}: must have a complete head.`);
  const language = html.match(/<html[^>]*\blang="([^"]+)"/i)?.[1] || "en";
  for (const href of brandFontUrls(language)) {
    const tags = [...head.matchAll(/<link\b[^>]*>/g)].map(match => match[0]).filter(tag => tag.includes(`href="${href}"`));
    assert.equal(tags.length, 1, `${label}: preload ${href} once.`);
    assert.match(tags[0], /rel="preload"/);
    assert.match(tags[0], /as="font"/);
    assert.match(tags[0], /type="font\/woff2"/);
    assert.match(tags[0], /\bcrossorigin\b/);
  }
  assert.ok(head.includes(`href="${BRAND_STYLESHEET}"`), `${label}: must load the current shared stylesheet.`);
}

const css = await readFile(new URL(`../public${BRAND_STYLESHEET.split("?")[0]}`, import.meta.url), "utf8");
const faces = [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)].map(match => match[1]);
assert.equal(faces.length, 6);
for (const face of faces) {
  assert.match(face, /font-family:"Readex Pro"/);
  assert.match(face, /font-display:swap/);
  assert.match(face, /font-weight:(400|500|600);/);
}
assert.doesNotMatch(css, /font-weight\s*:\s*(?:[789]00|bold|bolder)\b/);
assert.match(css, /font-synthesis:none/);
assert.match(css, /--(?:sans|font):"Readex Pro","Noto Sans Arabic",system-ui,sans-serif/);
for (const href of brandFontUrls("ar")) {
  const bytes = await readFile(new URL(`../public${href}`, import.meta.url));
  assert.equal(bytes.subarray(0, 4).toString(), "wOF2", `${href} must be a valid WOFF2 asset.`);
}
assertFontHead(await readFile(new URL("../public/index.html", import.meta.url), "utf8"), "Static home");

// Test real business rendering without creating or modifying any database records.
const businessService = createEmployerService({
  async query(sql, params) {
    if (sql.includes("from businesses where slug=")) return { rows: params[0] === "font-check" ? [{
      id: "font-fixture", slug: "font-check", name: "Font check", area: "Salmiya",
      about: "A presentation-only test fixture.", instagram: null
    }] : [] };
    if (sql.includes("from ads")) return { rows: [] };
    throw new Error("Unexpected query in font presentation test");
  }
});
for (const language of [...ALL_LANGS.map(item => item.code), "fil"]) {
  const response = detailPage({
    title: "Font check", description: "Font check", url: "https://example.test/a/font-check",
    index: false, body: "<h1>Font check</h1>", language
  });
  assertFontHead(await response.text(), `Ad template ${language}`);
  for (const slug of ["font-check", "missing"]) {
    let html, status;
    await businessService.renderBusinessPage({
      writeHead(code) { status = code; },
      end(body) { html = body; }
    }, slug, new URL(`https://example.test/b/${slug}?lang=${language}`), "https://example.test");
    assert.equal(status, slug === "font-check" ? 200 : 404);
    assert.ok(html.includes(`<html lang="${normalizeLanguage(language)}"`));
    assertFontHead(html, `Business ${slug} ${language}`);
  }
}

if (process.env.REPLIT_DEV_DOMAIN) {
  const origin = `https://${process.env.REPLIT_DEV_DOMAIN}`;
  for (const language of [...ALL_LANGS.map(item => item.code), "fil"]) {
    for (const path of ["/", "/index.html", "/a/sample-job-01", "/a/sample-worker-01", "/a/not-an-ad", "/b/font-check-missing"]) {
      const response = await fetch(`${origin}${path}?lang=${language}`);
      assert.ok([200, 404].includes(response.status));
      const html = await response.text();
      assert.ok(html.includes(`<html lang="${normalizeLanguage(language)}"`));
      assertFontHead(html, `${path} ${language}`);
    }
  }
  for (const href of brandFontUrls("ar")) {
    const response = await fetch(`${origin}${href}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /font\/woff2/);
    assert.match(response.headers.get("cache-control"), /immutable/);
  }
}
console.log("PASS swap faces, real WOFF2 files, shipped weights, cache version, and font preloads on all page templates in enabled languages.");
