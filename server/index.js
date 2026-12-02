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
import { localizedAdTitle, localizedAdNote, adPageMetadata } from "../public/ad-labels.js";
import { bilingualVersions, bilingualIssue } from "../public/bilingual-text.js";
import { backfillBilingualText } from "./bilingual-backfill.js";
import { isValidInternationalPhone, normalizeInternationalPhone } from "../public/phone.js";
import { findSample, listSampleJobs, sampleWorkers, seedSampleJobs } from "./sample-jobs.js";
import { EXPERIENCE_BANDS, SPOKEN_LANGUAGES } from "../public/worker-fields.js";
import { createAdminService } from "./admin.js";
import { applySecurityHeaders, csrfFailure, getClientIp, isProduction, keyedHash } from "./security.js";
import { errorPage, privacyPage } from "./public-pages.js";
import { startCleanup } from "./cleanup.js";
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
const adminApi = createAdminService(pool, employers.resolveSession);
const port = Number(process.env.PORT || 5000);
const siteUrl = "https://servekuwait.com";
const canonicalHosts = new Set(["servekuwait.com", "www.servekuwait.com"]);
const allowedCategories = new Map(CATEGORIES.filter(category => category.titles).map(category => [category.key, new Set(category.titles)]));
const publicListingColumns = `id, created_at, expires_at, kind, lang, category, job_title, job_title_custom, title,title_en,title_ar,note_en,note_ar,
  area, salary, benefits, can_transfer, residency_title, description, poster_name,
  age, experience_band, languages_spoken, featured, hidden`;
const maxBodyBytes = 32 * 1024;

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
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) throw Object.assign(new Error("Request too large"), { status: 413 });
    chunks.push(chunk);
  }
  try {
    const value = bytes ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid JSON");
    return value;
  }
  catch { throw Object.assign(new Error("Invalid JSON"), { status: 400 }); }
}

function validateAd(input, existing = {}) {
  let issue = null;
  const add = (condition, error, field) => {
    if (!condition && !issue) issue = { error, field };
  };
  const kind = input.kind;
  const category = String(input.category || "");
  const jobTitle = String(input.job_title || "").trim();
  const customJobTitle = category === "other" || (kind === "seeking" && input.job_title_custom === true);
  const versions = bilingualVersions(input, existing);
  if (!customJobTitle) {
    versions.title_en = input.title_en ?? null;
    versions.title_ar = input.title_ar ?? null;
  }
  const versionError = bilingualIssue({ ...input, ...versions }, { custom: customJobTitle, feePattern: FEE_PATTERN, scopePattern: OUT_OF_SCOPE });
  if (versionError) return versionError;
  const title = String(input.title || jobTitle).trim();
  const description = String(input.description || "").trim();
  const posterName = String(input.poster_name || "").trim();
  const area = String(input.area || "").trim();
  const whatsapp = normalizeInternationalPhone(input.whatsapp) || "";
  const language = String(input.lang || "");
  const salary = input.salary == null || input.salary === "" ? null : Number(input.salary);
  const age = input.age == null || input.age === "" ? null : Number(input.age);
  const benefits = Array.isArray(input.benefits) ? [...new Set(input.benefits)] : [];
  const canTransfer = input.can_transfer || (kind === "seeking" ? "unknown" : null);
  const experienceBand = input.experience_band == null || input.experience_band === "" ? null : input.experience_band;
  const languagesInput = input.languages_spoken ?? [];
  const languagesSpoken = Array.isArray(languagesInput) ? [...new Set(languagesInput)] : [];
  const residencyTitle = String(input.residency_title || "").trim() || null;
  const categoryTitles = allowedCategories.get(category);

  add(["hiring", "seeking"].includes(kind), "eGeneric", "kind");
  add(LANGS.some(languageOption => languageOption.code === language), "eGeneric", "lang");
  add(Boolean(categoryTitles) || category === "other", "eCategory", "category");
  add(input.job_title_custom == null || typeof input.job_title_custom === "boolean", "eJobTitle", "job_title");
  add(input.job_title_custom !== true || customJobTitle, "eJobTitle", "job_title");
  if (customJobTitle) {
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
    add(area.length <= 40 && (area === "" || AREAS.includes(area)), "eArea", "area");
    add(description.length <= 800, "eDetails", "description");
    add(posterName.length >= 2 && posterName.length <= 60, "eName", "poster_name");
    add(age === null || (Number.isInteger(age) && age >= 18 && age <= 75), "eAge", "age");
    add(experienceBand === null || EXPERIENCE_BANDS.includes(experienceBand), "eExperience", "experience_band");
    add(Array.isArray(languagesInput) && languagesInput.length <= SPOKEN_LANGUAGES.length &&
      languagesSpoken.every(code => SPOKEN_LANGUAGES.some(option => option.code === code)), "eLanguages", "languages_spoken");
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
    add(experienceBand === null, "eExperience", "experience_band");
    add(Array.isArray(languagesInput) && languagesSpoken.length === 0, "eLanguages", "languages_spoken");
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
      ...versions, kind, lang: language, category, job_title: jobTitle, job_title_custom: customJobTitle, title, area, salary, benefits,
      can_transfer: canTransfer, residency_title: residencyTitle, description,
      poster_name: posterName, whatsapp, age, experience_band: experienceBand, languages_spoken: languagesSpoken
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

async function sendPage(res, page) {
  res.writeHead(page.status, Object.fromEntries(page.headers));
  return res.end(await page.text());
}

function gonePage(req) {
  return errorPage(404, pageLanguage(req));
}

async function handleSampleAdPage(req, res, id) {
  const ad = await findSample(pool, id);
  if (!ad) {
    const page = gonePage(req);
    res.writeHead(page.status, Object.fromEntries(page.headers));
    return res.end(await page.text());
  }
  const language = pageLanguage(req);
  const body = adCard(ad, { language, canContact: false, sample: true });
  const page = detailPage({
    ...adPageMetadata(ad, language, { sample: true }),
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
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    const page = gonePage(req);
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
    const page = gonePage(req);
    res.writeHead(page.status, Object.fromEntries(page.headers)); return res.end(await page.text());
  }
  const hiring = ad.kind === "hiring";
  let business = null;
  if (hiring && ad.business_id) {
    if (req.method === "GET") await employers.recordView(ad.id, req.headers["user-agent"]);
    business = await employers.renderAdBusinessLink(ad.business_id);
  }
  const language = pageLanguage(req, ad.lang);
  const pageText = EMPLOYER_STRINGS[language] || EMPLOYER_STRINGS.en;
  const strings = STRINGS[language] || STRINGS.en;
  const url = `${siteUrl}/a/${ad.id}`;
  const benefits = (ad.benefits || []).map(item => strings.benefits[item] || item).join(language === "ar" ? "، " : ", ");
  const { title, description } = adPageMetadata(ad, language);
  const jobLabel = localizedAdTitle(ad, language);
  const message = (hiring ? strings.waMsgHiring : strings.waMsgSeeking)
    .replace("{title}", jobLabel).replace("{name}", ad.poster_name).replace("{cat}", jobLabel);
  const canContact = hiring || canContactWorkers;
  const body = adCard(ad, { language, canContact });
  let structuredData;
  if (hiring) {
    const job = {
      "@context": "https://schema.org/", "@type": "JobPosting",
      title: jobLabel,
      description: `<p>${esc(localizedAdNote(ad, language))}</p>${benefits ? `<p>${esc(strings.fProvided)}: ${esc(benefits)}</p>` : ""}`,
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
    contactHref, businessLink, language, nonce: req.cspNonce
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
          employer_verified_phone: account.business.whatsapp === account.phone
        }
      };
    }
    return {
      businessId: null,
      input: { ...input, kind, whatsapp: input.whatsapp || account.phone, is_business: false }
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
    const listings = [...rows.rows, ...await listSampleJobs(pool), ...sampleWorkers()];
    listings.sort((a, b) => Number(Boolean(a.is_sample)) - Number(Boolean(b.is_sample)) || new Date(b.created_at) - new Date(a.created_at));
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
    if (await employers.blocked(account, validated.ad.whatsapp)) return sendJson(res, 403, { error: "posting_blocked" });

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
        validated.ad.age, account.id, validated.ad.whatsapp === account.phone,
        validated.ad.experience_band, validated.ad.languages_spoken, validated.ad.job_title_custom,
        validated.ad.title_en, validated.ad.title_ar, validated.ad.note_en, validated.ad.note_ar
      ];
      await client.query(`insert into ads
        (id, business_id, kind, lang, category, job_title, title, area, salary, benefits, can_transfer,
         residency_title, description, poster_name, whatsapp, age, account_id, whatsapp_verified,
         experience_band, languages_spoken, job_title_custom,title_en,title_ar,note_en,note_ar)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)`, values);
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
    const ownerSql = `account_id = $2`;
    const existing = await pool.query(
      `select kind,job_title,description,title_en,title_ar,note_en,note_ar from ads where id = $1 and ${ownerSql}`,
      [id, account.id]
    );
    if (!existing.rowCount) return sendJson(res, 404, { error: "not_found" });
    const input = await readJson(req);
    const prepared = await prepareAccountAd(input, account, existing.rows[0].kind);
    if (prepared.error) return sendJson(res, 400, { error: prepared.error, field: prepared.field });
    const validated = validateAd(prepared.input, existing.rows[0]);
    if (validated.error) return sendJson(res, 400, { error: validated.error, field: validated.field });
    const a = validated.ad;
    if (await employers.blocked(account, a.whatsapp)) return sendJson(res, 403, { error: "posting_blocked" });
    const result = await pool.query(
      `update ads set business_id = $2, lang = $3, category = $4, job_title = $5, title = $6,
        area = $7, salary = $8, benefits = $9, can_transfer = $10, residency_title = $11,
        description = $12, poster_name = $13, whatsapp = $14, age = $15, whatsapp_verified = $17,
         experience_band = $18, languages_spoken = $19, job_title_custom = $20,
         title_en=$21,title_ar=$22,note_en=$23,note_ar=$24
       where id = $1 and account_id = $16 and hidden = false
       returning id`,
      [id, prepared.businessId, a.lang, a.category, a.job_title, a.title, a.area, a.salary,
        a.benefits, a.can_transfer, a.residency_title, a.description, a.poster_name, a.whatsapp, a.age,
        account.id, a.whatsapp === account.phone, a.experience_band, a.languages_spoken, a.job_title_custom,
        a.title_en,a.title_ar,a.note_en,a.note_ar]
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
        const reporterHash = keyedHash(getClientIp(req), "reporter");
        await client.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`reporter:${reporterHash}`]);
        const ad = await client.query(
          "select id from ads where id = $1 and hidden = false and expires_at > now() for update",
          [id]
        );
        if (!ad.rowCount) {
          await client.query("rollback");
          return sendJson(res, 404, { error: "not_found" });
        }
        const recent = await client.query("select count(*)::int as count from reports where reporter_hash=$1 and created_at>now()-interval '24 hours'", [reporterHash]);
        if (recent.rows[0].count >= 25) {
          await client.query("rollback");
          return sendJson(res, 429, { error: "report_rate_limit" });
        }
        await client.query("insert into reports (ad_id,reporter_hash) values ($1,$2) on conflict(ad_id,reporter_hash) do nothing", [id, reporterHash]);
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
  const canonical = `<url><loc>${rootUrl}</loc><changefreq>hourly</changefreq></url><url><loc>${rootUrl}privacy</loc></url>`;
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

async function serveStatic(res, pathname, language = "en", { status = 200, versioned = false } = {}) {
  const relative = pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1));
  const path = resolve(root, relative);
  if (!path.startsWith(root + sep) && path !== resolve(root, "index.html")) return sendPage(res, errorPage(400, language));
  try {
    const fs = await import("node:fs/promises");
    const stat = await fs.stat(path);
    if (!stat.isFile()) return sendPage(res, errorPage(404, language));
    const isHtml = extname(path) === ".html";
    let home = isHtml ? (await fs.readFile(path, "utf8"))
        .replace("<!-- script-font-preloads -->", fontPreloads(language, { includeLatin: false }))
        .replace('<html lang="en" dir="ltr">', `<html lang="${language}" dir="${["ar", "ur"].includes(language) ? "rtl" : "ltr"}">`)
      : null;
    if (home && ["ar", "ur"].includes(language) && !home.includes('href="/fonts/readex-pro-arabic-400-normal.woff2"')) {
      home = home.replace("</head>", `${fontPreloads(language, { includeLatin: false })}</head>`);
    }
    if (path === resolve(root, "index.html")) {
      const strings = STRINGS[language] || STRINGS.en;
      const title = `Serve Kuwait · ${strings.tagline}`;
      const description = strings.tagline + " " + strings.footer;
      home = home.replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
        .replace(/href="\/privacy(?:\?lang=(?:en|ar|ur|tl))?"/g, `href="/privacy?lang=${language}"`)
        .replace(/(<meta (?:name="description"|property="og:description") content=")[^"]*"/g, `$1${esc(description)}"`)
        .replace(/(<meta property="og:title" content=")[^"]*"/, `$1${esc(title)}"`)
        .replace("</head>", `<meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(description)}"><meta name="twitter:image" content="${siteUrl}/assets/og.png"></head>`);
    }
    res.writeHead(status, {
      "content-type": mimeTypes[extname(path)] || "application/octet-stream",
      "content-length": home === null ? stat.size : Buffer.byteLength(home),
      "cache-control": isHtml ? "private, no-store, must-revalidate" : path.endsWith("/config.js") ? "no-cache" : extname(path) === ".woff2" || versioned ? "public, max-age=31536000, immutable" : "public, max-age=300",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin"
    });
    if (home !== null) return res.end(home);
    createReadStream(path).pipe(res);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return sendPage(res, errorPage(404, language));
    throw error;
  }
}

const server = createServer(async (req, res) => {
  applySecurityHeaders(req, res);
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const isRead = req.method === "GET" || req.method === "HEAD";
    if (!isProduction()) res.setHeader("X-Robots-Tag", "noindex, nofollow");
    const forbidden = csrfFailure(req);
    if (forbidden) return sendJson(res, 403, { error: forbidden });
    if (url.pathname === "/health" && isRead) {
      await pool.query("select 1");
      return sendJson(res, 200, { ok: true });
    }
    if ((url.pathname === "/api/account" || url.pathname.startsWith("/api/account/") || url.pathname.startsWith("/api/employer/")) &&
        await employers.handleApi(req, res, url, readJson)) return;
    if (await adminApi(req, res, url, readJson)) return;
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    if (url.pathname === "/sitemap.xml" && isRead) return await handleSitemap(res);
    if (url.pathname === "/robots.txt" && isRead) {
      return sendText(res, 200, `User-agent: *\nDisallow: /admin\nDisallow: /api/\nDisallow: /contact/\nDisallow: /delete/\nDisallow: /status/\nSitemap: ${siteUrl}/sitemap.xml\n`);
    }
    if (url.pathname === "/privacy" && isRead) return sendPage(res, privacyPage(pageLanguage(req)));
    if ((url.pathname === "/admin" || url.pathname === "/admin.html") && isRead) {
      const account = await employers.resolveSession(req);
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      return serveStatic(res, "/admin.html", pageLanguage(req), { status: !account ? 401 : employers.isAdmin(account) ? 200 : 403 });
    }
    const contact = url.pathname.match(/^\/contact\/([0-9a-f-]{36})$/i);
    if (contact && req.method === "GET") {
      return await employers.contactRedirect(req, res, contact[1], url.searchParams.get("text"), req.headers["user-agent"]);
    }
    const businessPage = url.pathname.match(/^\/b\/([^/]+)$/);
    if (businessPage && isRead) {
      return await employers.renderBusinessPage(res, businessPage[1], url, siteUrl, req.cspNonce);
    }
    const adPage = url.pathname.match(/^\/a\/([^/]+)$/);
    if (adPage && isRead) return await handleAdPage(req, res, adPage[1]);
    if (req.method !== "GET" && req.method !== "HEAD") return sendPage(res, errorPage(405, pageLanguage(req)));
    return await serveStatic(res, url.pathname, pageLanguage(req), { versioned: /^[\w.-]+$/.test(url.searchParams.get("v") || "") });
  } catch (error) {
    if (res.headersSent) return res.destroy();
    if (!error.status || error.status >= 500) console.error("Request failed", req.method, error.code || error.name);
    if (req.url.startsWith("/api/")) return sendJson(res, error.status || 500, { error: error.status ? error.message : "server_error" });
    return sendPage(res, errorPage(error.status || 500, pageLanguage(req)));
  }
});

let stopCleanup;
async function start() {
  if (!process.env.SESSION_SECRET) throw new Error("SESSION_SECRET is required");
  await pool.query(
    "insert into app_settings (id, require_verification) values (1, false) on conflict (id) do nothing"
  );
  await seedSampleJobs(pool);
  await backfillBilingualText(pool);
  server.listen(port, "0.0.0.0", () => console.log(`Serve Kuwait listening on port ${port}`));
  stopCleanup = startCleanup(pool);
}

start().catch(async error => {
  console.error("Application startup failed", error.code || error.name);
  await pool.end();
  process.exitCode = 1;
});

async function shutdown() {
  stopCleanup?.();
  server.close();
  await pool.end();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
