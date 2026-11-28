import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createEmployerService } from "./employers.js";
import { EMPLOYER_STRINGS } from "../public/employer-i18n.js";
import { adCard, detailPage, pageLanguage } from "./ad-presentation.js";
import { fontPreloads } from "../public/font-assets.js";
import { STRINGS } from "../public/i18n.js";
import { isValidInternationalPhone, normalizeInternationalPhone } from "../public/phone.js";
import { SAMPLE_ADS } from "../public/sample.js";
import {
  AREAS,
  BENEFITS,
  CATEGORIES,
  FEE_PATTERN,
  LANGS,
  OUT_OF_SCOPE,
  TRANSFER
} from "../public/config.js";

const { Pool } = pg;
const root = resolve(fileURLToPath(new URL("../public", import.meta.url)));
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
const employers = createEmployerService(pool);
const port = Number(process.env.PORT || 5000);
const siteUrl = (process.env.PUBLIC_SITE_URL || "https://servekuwait.com").replace(/\/+$/, "");
const canonicalHosts = new Set(["servekuwait.com", "www.servekuwait.com"]);
const allowedCategories = new Map(CATEGORIES.filter(category => category.titles).map(category => [category.key, new Set(category.titles)]));
const benefitLabel = { accommodation: "accommodation", transport: "transport", food: "food" };
const publicListingColumns = `id, created_at, expires_at, kind, lang, category, job_title, title,
  area, salary, benefits, can_transfer, residency_title, description, poster_name,
  age, featured, hidden`;
const maxBodyBytes = 32 * 1024;

function sampleDataEnabled() {
  const production = process.env.NODE_ENV === "production" ||
    process.env.REPLIT_DEPLOYMENT === "1" ||
    process.env.REPLIT_DEPLOYMENT === "true";
  return !production && process.env.SAMPLE_DATA !== "off";
}

function sendJson(res, status, value) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(JSON.stringify(value));
}

function sendText(res, status, text) {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  res.end(text);
}

async function readJson(req) {
  let data = "";
  for await (const chunk of req) {
    data += chunk;
    if (Buffer.byteLength(data) > maxBodyBytes) throw Object.assign(new Error("Request too large"), { status: 413 });
  }
  try { return data ? JSON.parse(data) : {}; }
  catch { throw Object.assign(new Error("Invalid JSON"), { status: 400 }); }
}

function validateAd(input) {
  let issue = null;
  const add = (condition, error, field) => {
    if (!condition && !issue) issue = { error, field };
  };
  const kind = input.kind;
  const category = String(input.category || "");
  const jobTitle = String(input.job_title || "").trim();
  const title = String(input.title || jobTitle).trim();
  const description = String(input.description || "").trim();
  const posterName = String(input.poster_name || "").trim();
  const area = String(input.area || "").trim();
  const whatsapp = normalizeInternationalPhone(input.whatsapp) || "";
  const language = String(input.lang || "");
  const salary = input.salary == null || input.salary === "" ? null : Number(input.salary);
  const age = input.age == null || input.age === "" ? null : Number(input.age);
  const benefits = Array.isArray(input.benefits) ? [...new Set(input.benefits)] : [];
  const canTransfer = input.can_transfer || null;
  const residencyTitle = String(input.residency_title || "").trim() || null;
  const categoryTitles = allowedCategories.get(category);

  add(["hiring", "seeking"].includes(kind), "eGeneric", "kind");
  add(LANGS.some(languageOption => languageOption.code === language), "eGeneric", "lang");
  add(Boolean(categoryTitles) || category === "other", "eCategory", "category");
  if (category === "other") {
    add(!OUT_OF_SCOPE.test(jobTitle), "eScope", "job_other");
    add(!/\d{4,}/.test(jobTitle), "eId", "job_other");
    add(jobTitle.length >= 2 && jobTitle.length <= 40, "eJobOther", "job_other");
  } else {
    add(Boolean(categoryTitles?.has(jobTitle)), "eJobTitle", "job_title");
  }
  add(title.length >= 2 && title.length <= 70, "eJobTitle", "job_title");

  if (kind === "seeking") {
    add(TRANSFER.includes(canTransfer), "eTransfer", "can_transfer");
    add(residencyTitle === null ||
      (residencyTitle.length >= 2 && residencyTitle.length <= 60 && !/\d{4,}/.test(residencyTitle)),
    "eResidency", "residency_title");
    add(salary === null || (Number.isInteger(salary) && salary >= 0 && salary <= 5000), "eSalary", "salary");
    add(area.length <= 40 && AREAS.includes(area), "eArea", "area");
    add(description.length >= 10 && description.length <= 800, "eDetails", "description");
    add(posterName.length >= 2 && posterName.length <= 60, "eName", "poster_name");
    add(Number.isInteger(age) && age >= 18 && age <= 75, "eAge", "age");
    add(isValidInternationalPhone(whatsapp), "ePhone", "whatsapp");
    add(input.in_kuwait === true, "eInKuwait", "in_kuwait");
  } else {
    add(salary === null || (Number.isInteger(salary) && salary >= 0 && salary <= 5000), "eSalary", "salary");
    add(description.length >= 10 && description.length <= 800, "eDetails", "description");
    add(posterName.length >= 2 && posterName.length <= 80, "eName", "poster_name");
    add(area.length <= 40 && AREAS.includes(area), "eArea", "area");
    add(isValidInternationalPhone(whatsapp), "ePhone", "whatsapp");
    add(age === null, "eAge", "age");
    add(input.is_business === true, "eBusinessCheck", "is_business");
    add(input.no_fees === true, "eNoFeesCheck", "no_fees");
    add(canTransfer === null, "eTransfer", "can_transfer");
    add(residencyTitle === null, "eResidency", "residency_title");
  }
  add(benefits.every(benefit => BENEFITS.includes(benefit)) && (kind === "hiring" || benefits.length === 0), "eBenefits", "benefits");
  const feeText = `${title} ${description}`;
  const feeMatch = FEE_PATTERN.test(feeText);
  add(!feeMatch, "eFees", FEE_PATTERN.test(title) ? "job_title" : "description");
  const idField = /\d{12}/.test(residencyTitle || "") ? "residency_title" : "description";
  add(!/\d{12}/.test(`${description} ${residencyTitle || ""}`), "eId", idField);

  if (issue) return issue;
  return {
    ad: {
      kind, lang: language, category, job_title: jobTitle, title, area, salary, benefits,
      can_transfer: canTransfer, residency_title: residencyTitle, description,
      poster_name: posterName, whatsapp, age
    }
  };
}

function adIsLive(row) {
  return row && !row.hidden && new Date(row.expires_at) > new Date();
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

function gonePage() {
  return detailPage({
    title: "Ad not available · Serve Kuwait",
    description: "This ad has been removed or has expired.",
    url: `${siteUrl}/`, index: false, status: 404,
    body: `<div class="card"><h1>This ad is no longer available</h1><p class="meta">It was removed or has expired.</p><a class="btn all" href="/">See all jobs and workers</a></div>`
  });
}

async function handleSampleAdPage(req, res, id) {
  const ad = sampleDataEnabled() ? SAMPLE_ADS.find(item => item.id === id) : null;
  if (!ad) {
    const page = gonePage();
    res.writeHead(page.status, Object.fromEntries(page.headers));
    return res.end(await page.text());
  }
  const employer = await employers.resolveSession(req);
  const canContact = Boolean(employer?.business);
  const isWorker = ad.kind === "seeking";
  const language = pageLanguage(req);
  const body = adCard(ad, { language, canContact: !isWorker || canContact, sample: true });
  const page = detailPage({
    title: `${ad.job_title} · Sample listing · Serve Kuwait`,
    description: `Sample listing only. ${ad.description}`,
    url: `${siteUrl}/a/${encodeURIComponent(ad.id)}`,
    index: false,
    language,
    body
  });
  res.writeHead(page.status, Object.fromEntries(page.headers));
  res.end(await page.text());
}

async function handleAdPage(req, res, id) {
  if (/^sample-(?:job|worker)-\d{2}$/.test(id)) return handleSampleAdPage(req, res, id);
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    const page = gonePage();
    res.writeHead(page.status, Object.fromEntries(page.headers)); return res.end(await page.text());
  }
  const employer = await employers.resolveSession(req);
  const canContactWorkers = Boolean(employer?.business);
  const result = await pool.query(
    `select ${publicListingColumns},
      case when kind = 'hiring' or $2 then whatsapp else null end as whatsapp,
      business_id
     from ads where id = $1`,
    [id, canContactWorkers]
  );
  const ad = result.rows[0];
  if (!adIsLive(ad)) {
    const page = gonePage();
    res.writeHead(page.status, Object.fromEntries(page.headers)); return res.end(await page.text());
  }
  const hiring = ad.kind === "hiring";
  let business = null;
  if (hiring && ad.business_id) {
    await employers.recordView(ad.id, req.headers["user-agent"]);
    business = await employers.renderAdBusinessLink(ad.business_id);
  }
  const language = pageLanguage(req, ad.lang);
  const pageText = EMPLOYER_STRINGS[language] || EMPLOYER_STRINGS.en;
  const strings = STRINGS[language] || STRINGS.en;
  const url = `${siteUrl}/a/${ad.id}`;
  const benefits = (ad.benefits || []).map(item => benefitLabel[item] || item).join(", ");
  const benefitsText = benefits ? ` + ${benefits}` : "";
  const pay = ad.salary ? `KD ${ad.salary} / month${benefitsText}` : benefits;
  const title = hiring
    ? `${ad.job_title} job in ${ad.area}${ad.salary ? `, KD ${ad.salary}` : ""} · Serve Kuwait`
    : `${ad.job_title} looking for work in ${ad.area} · Serve Kuwait`;
  const description = (hiring ? `${ad.poster_name} is hiring. ` : `${ad.poster_name}${ad.age ? `, ${ad.age}` : ""}. `) +
    (pay ? `${pay}. ` : "") + ad.description.slice(0, 140);
  const jobLabel = strings.jobs[ad.job_title] || ad.job_title;
  const message = (hiring ? strings.waMsgHiring : strings.waMsgSeeking)
    .replace("{title}", jobLabel).replace("{name}", ad.poster_name).replace("{cat}", jobLabel);
  const canContact = hiring || canContactWorkers;
  const body = adCard(ad, { language, canContact });
  let structuredData;
  if (hiring) {
    const job = {
      "@context": "https://schema.org/", "@type": "JobPosting",
      title: ad.job_title,
      description: `<p>${esc(ad.description)}</p>${benefits ? `<p>Provided: ${esc(benefits)}</p>` : ""}`,
      identifier: { "@type": "PropertyValue", name: "Serve Kuwait", value: ad.id },
      datePosted: ad.created_at, validThrough: ad.expires_at,
      hiringOrganization: { "@type": "Organization", name: ad.poster_name },
      jobLocation: { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: ad.area, addressCountry: "KW" } },
      directApply: false, url
    };
    if (ad.salary) job.baseSalary = { "@type": "MonetaryAmount", currency: "KWD", value: { "@type": "QuantitativeValue", value: ad.salary, unitText: "MONTH" } };
    structuredData = JSON.stringify(job).replace(/</g, "\\u003c");
  }
  const canonical = canonicalHosts.has(new URL(req.url, `http://${req.headers.host}`).hostname.toLowerCase());
  const businessLink = business
    ? `<a href="/b/${encodeURIComponent(business.slug)}?lang=${encodeURIComponent(language)}">${esc(pageText.openBusiness)}</a>`
    : undefined;
  const contactHref = hiring && business
    ? `/contact/${ad.id}?text=${encodeURIComponent(message)}`
    : !hiring && canContactWorkers
      ? `/contact/${ad.id}?text=${encodeURIComponent(message)}`
    : undefined;
  const page = detailPage({
    title, description, url, index: hiring && canonical, body, jsonld: structuredData,
    contactHref, businessLink, language
  });
  res.writeHead(page.status, Object.fromEntries(page.headers)); res.end(await page.text());
}

async function handleApi(req, res, url) {
  async function prepareAccountAd(input, account, expectedKind) {
    if (!account) return { error: "login_required" };
    const kind = expectedKind || input.kind;
    if (expectedKind && input.kind !== expectedKind) return { error: "ad_kind_locked", field: "kind" };
    if (kind === "hiring") {
      if (!account.business) return { error: "business_profile_required" };
      return {
        businessId: account.business.id,
        input: {
          ...input, kind,
          area: account.business.area,
          poster_name: account.business.name,
          whatsapp: account.business.whatsapp,
          is_business: true,
          employer_verified_phone: true
        }
      };
    }
    return {
      businessId: null,
      input: { ...input, kind, whatsapp: account.phone, is_business: false }
    };
  }

  if (req.method === "GET" && url.pathname === "/api/ads") {
    const employer = await employers.resolveSession(req);
    const canSeeWorkers = Boolean(employer?.business);
    const rows = await pool.query(`select ${publicListingColumns},
      case when kind = 'hiring' or $1 then whatsapp else null end as whatsapp,
      (select b.slug from businesses b where b.id = ads.business_id) as business_slug
      from ads
      where hidden = false and expires_at > now()
      order by created_at desc limit 1000`, [canSeeWorkers]);
    const listings = [...rows.rows];
    if (sampleDataEnabled()) {
      listings.push(...SAMPLE_ADS.map(ad => ({
        ...ad,
        whatsapp: ad.kind === "seeking" && !canSeeWorkers ? null : ad.whatsapp,
        business_slug: null
      })));
    }
    listings.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    return sendJson(res, 200, listings.slice(0, 1000));
  }
  if (req.method === "POST" && url.pathname === "/api/ads") {
    const input = await readJson(req);
    const account = await employers.resolveSession(req);
    const prepared = await prepareAccountAd(input, account);
    if (prepared.error) {
      const status = prepared.error === "login_required" ? 401 : prepared.error === "business_profile_required" ? 409 : 400;
      return sendJson(res, status, { error: prepared.error, field: prepared.field });
    }
    const { businessId, input: validationInput } = prepared;
    const validated = validateAd(validationInput);
    if (validated.error) return sendJson(res, 400, { error: validated.error, field: validated.field });

    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("select pg_advisory_xact_lock(hashtext($1))", [validated.ad.whatsapp]);
      const recent = await client.query(
        "select count(*)::int as count from ads where whatsapp = $1 and created_at > now() - interval '24 hours'",
        [validated.ad.whatsapp]
      );
      if (recent.rows[0].count >= 3) {
        await client.query("rollback");
        return sendJson(res, 429, { error: "rate_limit" });
      }
      const id = randomUUID();
      const values = [
        id, businessId, validated.ad.kind, validated.ad.lang, validated.ad.category,
        validated.ad.job_title, validated.ad.title, validated.ad.area, validated.ad.salary,
        validated.ad.benefits, validated.ad.can_transfer, validated.ad.residency_title,
        validated.ad.description, validated.ad.poster_name, validated.ad.whatsapp,
        validated.ad.age
      ];
      await client.query(`insert into ads
        (id, business_id, kind, lang, category, job_title, title, area, salary, benefits, can_transfer,
         residency_title, description, poster_name, whatsapp, age)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`, values);
      if (businessId) await client.query("insert into ad_stats (ad_id) values ($1) on conflict (ad_id) do nothing", [id]);
      await client.query("commit");
      return sendJson(res, 201, { id, status: "live" });
    } catch (error) {
      await client.query("rollback").catch(() => {});
      if (error.code === "23505") return sendJson(res, 409, { error: "duplicate" });
      throw error;
    } finally { client.release(); }
  }

  const editRoute = url.pathname.match(/^\/api\/ads\/([0-9a-f-]{36})$/i);
  if (editRoute && req.method === "PUT") {
    const account = await employers.resolveSession(req);
    if (!account) return sendJson(res, 401, { error: "login_required" });
    const id = editRoute[1];
    const ownerSql = `((kind = 'seeking' and business_id is null and whatsapp = $2)
      or (kind = 'hiring' and business_id = $3))`;
    const existing = await pool.query(
      `select kind from ads where id = $1 and ${ownerSql}`,
      [id, account.phone, account.business?.id || null]
    );
    if (!existing.rowCount) return sendJson(res, 404, { error: "not_found" });
    const input = await readJson(req);
    const prepared = await prepareAccountAd(input, account, existing.rows[0].kind);
    if (prepared.error) return sendJson(res, 400, { error: prepared.error, field: prepared.field });
    const validated = validateAd(prepared.input);
    if (validated.error) return sendJson(res, 400, { error: validated.error, field: validated.field });
    const a = validated.ad;
    const result = await pool.query(
      `update ads set business_id = $2, lang = $3, category = $4, job_title = $5, title = $6,
        area = $7, salary = $8, benefits = $9, can_transfer = $10, residency_title = $11,
        description = $12, poster_name = $13, whatsapp = $14, age = $15
       where id = $1 and ((kind = 'seeking' and business_id is null and whatsapp = $16)
         or (kind = 'hiring' and business_id = $17)) and hidden = false
       returning id`,
      [id, prepared.businessId, a.lang, a.category, a.job_title, a.title, a.area, a.salary,
        a.benefits, a.can_transfer, a.residency_title, a.description, a.poster_name, a.whatsapp, a.age,
        account.phone, account.business?.id || null]
    );
    if (!result.rowCount) return sendJson(res, 404, { error: "not_found" });
    return sendJson(res, 200, { id, updated: true });
  }

  const route = url.pathname.match(/^\/api\/ads\/([0-9a-f-]{36})\/report$/i);
  if (route && req.method === "POST") {
    const [, id] = route;
    {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const ad = await client.query(
          "select id from ads where id = $1 and hidden = false and expires_at > now() for update",
          [id]
        );
        if (!ad.rowCount) {
          await client.query("rollback");
          return sendJson(res, 404, { error: "not_found" });
        }
        await client.query("insert into reports (ad_id) values ($1)", [id]);
        const reports = await client.query("select count(*)::int as count from reports where ad_id = $1", [id]);
        if (reports.rows[0].count >= 3) await client.query("update ads set hidden = true where id = $1", [id]);
        await client.query("commit");
        return sendJson(res, 201, { reported: true });
      } catch (error) {
        await client.query("rollback").catch(() => {});
        throw error;
      } finally { client.release(); }
    }
  }
  return sendJson(res, 404, { error: "not_found" });
}

async function handleSitemap(res) {
  const rootUrl = `${siteUrl}/`;
  const rows = await pool.query(`select id, created_at from ads
    where kind = 'hiring' and hidden = false and expires_at > now()
    order by created_at desc limit 5000`);
  const canonical = `<url><loc>${rootUrl}</loc><changefreq>hourly</changefreq></url>`;
  const adUrls = rows.rows.map(row => `<url><loc>${rootUrl}a/${row.id}</loc><lastmod>${new Date(row.created_at).toISOString().slice(0, 10)}</lastmod></url>`).join("");
  const businessUrls = (await employers.listBusinessSlugs()).map(row =>
    `<url><loc>${rootUrl}b/${encodeURIComponent(row.slug)}</loc><lastmod>${new Date(row.created_at).toISOString().slice(0, 10)}</lastmod></url>`
  ).join("");
  res.writeHead(200, { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=900", "x-content-type-options": "nosniff" });
  res.end(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${canonical}${adUrls}${businessUrls}</urlset>`);
}

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8", ".xml": "application/xml; charset=utf-8"
};

async function serveStatic(res, pathname, language = "en") {
  const relative = pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1));
  const path = resolve(root, relative);
  if (!path.startsWith(root + sep) && path !== resolve(root, "index.html")) return sendText(res, 400, "bad path");
  try {
    const fs = await import("node:fs/promises");
    const stat = await fs.stat(path);
    if (!stat.isFile()) return sendText(res, 404, "not found");
    const home = path === resolve(root, "index.html")
      ? (await fs.readFile(path, "utf8"))
        .replace("<!-- script-font-preloads -->", fontPreloads(language, { includeLatin: false }))
        .replace('<html lang="en" dir="ltr">', `<html lang="${language}" dir="${["ar", "ur"].includes(language) ? "rtl" : "ltr"}">`)
      : null;
    res.writeHead(200, {
      "content-type": mimeTypes[extname(path)] || "application/octet-stream",
      "content-length": home === null ? stat.size : Buffer.byteLength(home),
      "cache-control": home !== null ? "no-cache" : extname(path) === ".woff2" ? "public, max-age=31536000, immutable" : "public, max-age=300",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin"
    });
    if (home !== null) return res.end(home);
    createReadStream(path).pipe(res);
  } catch { sendText(res, 404, "not found"); }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && req.headers.origin) {
      let sameOrigin = false;
      try { sameOrigin = new URL(req.headers.origin).host.toLowerCase() === String(req.headers.host || "").toLowerCase(); }
      catch {}
      if (!sameOrigin) return sendJson(res, 403, { error: "origin_not_allowed" });
    }
    if (url.pathname === "/health") {
      await pool.query("select 1");
      return sendJson(res, 200, { ok: true });
    }
    if ((url.pathname.startsWith("/api/account/") || url.pathname.startsWith("/api/employer/")) &&
        await employers.handleApi(req, res, url, readJson)) return;
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    if (url.pathname === "/sitemap.xml" && req.method === "GET") return await handleSitemap(res);
    const contact = url.pathname.match(/^\/contact\/([0-9a-f-]{36})$/i);
    if (contact && req.method === "GET") {
      return await employers.contactRedirect(req, res, contact[1], url.searchParams.get("text"), req.headers["user-agent"]);
    }
    const businessPage = url.pathname.match(/^\/b\/([^/]+)$/);
    if (businessPage && req.method === "GET") {
      return await employers.renderBusinessPage(res, businessPage[1], url, siteUrl);
    }
    const adPage = url.pathname.match(/^\/a\/([^/]+)$/);
    if (adPage && req.method === "GET") return await handleAdPage(req, res, adPage[1]);
    if (req.method !== "GET" && req.method !== "HEAD") return sendText(res, 405, "method not allowed");
    return await serveStatic(res, url.pathname, pageLanguage(req));
  } catch (error) {
    if (res.headersSent) return res.destroy();
    if (error.status) return sendJson(res, error.status, { error: error.message });
    console.error("Request failed", req.method, req.url, error.code || error.name);
    return sendJson(res, 500, { error: "server_error" });
  }
});

async function start() {
  await pool.query(
    "insert into app_settings (id, require_verification) values (1, false) on conflict (id) do nothing"
  );
  server.listen(port, "0.0.0.0", () => console.log(`Serve Kuwait listening on port ${port}`));
}

start().catch(async error => {
  console.error("Application startup failed", error.code || error.name);
  await pool.end();
  process.exitCode = 1;
});

async function shutdown() {
  server.close();
  await pool.end();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
