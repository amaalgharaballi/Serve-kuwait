import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createEmployerService } from "./employers.js";
import { EMPLOYER_STRINGS } from "../public/employer-i18n.js";
import { formatInternationalPhone, isValidInternationalPhone, normalizeInternationalPhone, whatsappDestination } from "../public/phone.js";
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
const extraFonts = { ar: "Noto+Sans+Arabic:wght@400;500;600", ur: "Noto+Sans+Arabic:wght@400;500;600" };
const categoriesLabel = {
  kitchen: "Kitchen", service_crew: "Service crew", cafe: "Café", shop_sales: "Shop & sales",
  cleaning: "Cleaning", salon: "Salon", other: "Other"
};
const benefitLabel = { accommodation: "accommodation", transport: "transport", food: "food" };
const transferLabel = { ready: "Can transfer now", needs_release: "Needs release from employer", unknown: "Transfer: not sure" };
const replies = {
  verified: {
    en: "Thank you. Your Serve Kuwait ad is live: {url}\nServe Kuwait is free for workers. Never pay anyone to get a job.",
    ar: "شكراً. إعلانك في سيرف الكويت منشور الآن: {url}\nالموقع مجاني للعمال. لا تدفع لأي أحد مقابل الحصول على وظيفة.",
    hi: "धन्यवाद। आपका Serve Kuwait विज्ञापन लाइव है: {url}\nServe Kuwait वर्कर्स के लिए फ्री है। नौकरी पाने के लिए कभी किसी को पैसे न दें।",
    ur: "شکریہ۔ آپ کا Serve Kuwait اشتہار لائیو ہے: {url}\nServe Kuwait کام ڈھونڈنے والوں کے لیے مفت ہے۔ نوکری کے لیے کبھی کسی کو پیسے نہ دیں۔",
    tl: "Salamat. Live na ang Serve Kuwait ad mo: {url}\nLibre ang Serve Kuwait para sa mga manggagawa. Huwag kailanman magbayad para makakuha ng trabaho."
  },
  wrong_number: {
    en: "This code belongs to an ad with a different WhatsApp number. Please send it from the number on your ad.",
    ar: "هذا الرمز لإعلان برقم واتساب مختلف. يرجى إرساله من الرقم المكتوب في إعلانك.",
    hi: "यह कोड किसी दूसरे व्हाट्सऐप नंबर वाले विज्ञापन का है। कृपया इसे अपने विज्ञापन वाले नंबर से भेजें।",
    ur: "یہ کوڈ کسی دوسرے واٹس ایپ نمبر والے اشتہار کا ہے۔ براہ کرم اسے اپنے اشتہار والے نمبر سے بھیجیں۔",
    tl: "Para sa ad na may ibang WhatsApp number ang code na ito. Ipadala ito mula sa number na nasa ad mo."
  },
  not_found: {
    en: "We couldn't find that code. Codes work for 24 hours. Please post your ad again on Serve Kuwait.",
    ar: "لم نجد هذا الرمز. الرموز صالحة لمدة 24 ساعة. يرجى نشر إعلانك مرة أخرى في سيرف الكويت.",
    hi: "हमें यह कोड नहीं मिला। कोड 24 घंटे तक चलते हैं। कृपया Serve Kuwait पर अपना विज्ञापन फिर से पोस्ट करें।",
    ur: "ہمیں یہ کوڈ نہیں ملا۔ کوڈ 24 گھنٹے کے لیے ہوتے ہیں۔ براہ کرم Serve Kuwait پر اپنا اشتہار دوبارہ پوسٹ کریں۔",
    tl: "Hindi namin mahanap ang code na iyan. Gumagana ang code nang 24 oras. Paki-post ulit ang ad mo sa Serve Kuwait."
  }
};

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

function verificationConfigReady() {
  return process.env.WHATSAPP_ENABLED === "true" &&
    Boolean(process.env.WHATSAPP_VERIFY_TOKEN && process.env.WHATSAPP_APP_SECRET &&
      process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID &&
      process.env.WHATSAPP_BUSINESS_NUMBER);
}

function toLatinDigits(value) {
  return value.replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x6f0));
}

function validateAd(input) {
  const issues = [];
  const add = (condition, key) => { if (!condition) issues.push(key); };
  const kind = input.kind;
  const category = String(input.category || "");
  const jobTitle = String(input.job_title || "").trim();
  const title = String(input.title || jobTitle).trim();
  const description = String(input.description || "").trim();
  const posterName = String(input.poster_name || "").trim();
  const area = String(input.area || "").trim();
  const whatsapp = normalizeInternationalPhone(input.whatsapp) || "";
  const language = String(input.lang || "");
  const salary = input.salary === null || input.salary === "" ? null : Number(input.salary);
  const age = input.age === null || input.age === "" ? null : Number(input.age);
  const benefits = Array.isArray(input.benefits) ? [...new Set(input.benefits)] : [];
  const canTransfer = input.can_transfer || null;
  const residencyTitle = String(input.residency_title || "").trim() || null;
  const categoryTitles = allowedCategories.get(category);

  add(["hiring", "seeking"].includes(kind), "eGeneric");
  add(LANGS.some(languageOption => languageOption.code === language), "eGeneric");
  add(category === "other"
    ? jobTitle.length >= 2 && jobTitle.length <= 40 && !OUT_OF_SCOPE.test(jobTitle) && !/\d{4,}/.test(jobTitle)
    : Boolean(categoryTitles?.has(jobTitle)), "eScope");
  add(title.length >= 2 && title.length <= 70, "eMissing");
  add(area.length <= 40 && AREAS.includes(area), "eMissing");
  add(salary === null || (Number.isInteger(salary) && salary >= 0 && salary <= 5000), "eMissing");
  add(description.length >= 10 && description.length <= 800, "eMissing");
  add(posterName.length >= 2 && posterName.length <= 60, "eMissing");
  const validContact = isValidInternationalPhone(whatsapp);
  add(validContact, "ePhone");
  add(kind === "seeking" ? Number.isInteger(age) && age >= 18 && age <= 75 : age === null, "eAge");
  add(kind === "seeking" ? TRANSFER.includes(canTransfer) : canTransfer === null, "eTransfer");
  add(kind === "seeking"
    ? residencyTitle === null || (residencyTitle.length >= 2 && residencyTitle.length <= 60 && !/\d{4,}/.test(residencyTitle))
    : residencyTitle === null, "eId");
  add(benefits.every(benefit => BENEFITS.includes(benefit)) && (kind === "hiring" || benefits.length === 0), "eGeneric");
  add(!FEE_PATTERN.test(`${title} ${description}`), "eFees");
  add(!new RegExp("[0-9]{12}").test(`${description} ${residencyTitle || ""}`), "eId");
  add(kind === "hiring" ? input.is_business === true && input.no_fees === true : input.in_kuwait === true, "eChecks");

  if (issues.length) return { error: [...new Set(issues)][0] };
  return {
    ad: {
      kind, lang: language, category, job_title: jobTitle, title, area, salary, benefits,
      can_transfer: canTransfer, residency_title: residencyTitle, description,
      poster_name: posterName, whatsapp, age
    }
  };
}

function adIsLive(row) {
  return row && row.verified_at && !row.hidden && new Date(row.expires_at) > new Date();
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

const adStyle = `@font-face{font-family:"Readex Pro";font-weight:400;font-display:optional;src:url(/fonts/readex-pro-latin-400-normal.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+20AC,U+2122}@font-face{font-family:"Readex Pro";font-weight:400;font-display:optional;src:url(/fonts/readex-pro-arabic-400-normal.woff2) format("woff2");unicode-range:U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFC}@font-face{font-family:"Readex Pro";font-weight:600;font-display:optional;src:url(/fonts/readex-pro-latin-600-normal.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+20AC,U+2122}@font-face{font-family:"Readex Pro";font-weight:600;font-display:optional;src:url(/fonts/readex-pro-arabic-600-normal.woff2) format("woff2");unicode-range:U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFC}
*{box-sizing:border-box}body{margin:0;background:#F7F5F0;color:#14213D;font:400 16px/1.55 "Readex Pro","Noto Sans Arabic",system-ui,sans-serif}header{background:#fff;border-bottom:1px solid #E2DED5}header a{display:inline-flex;align-items:center;gap:10px;padding:14px 20px;text-decoration:none;font-size:22px;color:#14213D}header b{font-weight:600}header span{color:#0E4C92}main{max-width:640px;margin:24px auto 40px;padding:0 16px}.card{background:#fff;border:1px solid #E2DED5;border-radius:12px;padding:22px}.kind{display:inline-block;font-size:13px;font-weight:600;border-radius:6px;padding:2px 8px;border:1.5px solid #0E4C92;background:#0E4C92;color:#fff}.kind.s{background:#fff;border-color:#14213D;color:#14213D}h1{font-size:26px;line-height:1.2;margin:12px 0 4px}.meta{color:#5A6478}.pay{font-size:20px;font-weight:600;margin:12px 0 0}.tag{display:inline-block;font-size:13px;background:#E3EEFA;color:#0E4C92;border-radius:6px;padding:1px 8px;margin-top:8px}p.d{white-space:pre-line;margin:16px 0}.facts{color:#5A6478;font-size:14px}.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:10px 20px;border-radius:12px;font-weight:600;text-decoration:none;margin:18px 10px 0 0}.wa{background:#1F7A4D;color:#fff}.all{border:1px solid #8A8F9C;color:#14213D;background:#fff}.trust{margin-top:22px;font-size:14px;color:#14213D}@media(max-width:600px){.btn{width:100%;margin-right:0}}`;
const mark = `<svg width="37" height="28" viewBox="4 11 56 42" aria-hidden="true"><path d="M8 31a16 16 0 0 1 32 0z" fill="#0E4C92"/><path d="M24 33a16 16 0 0 0 32 0z" fill="#F2B33D"/></svg>`;

function detailPage({ title, description, url, index, body, jsonld, status = 200, contactHref, businessLink }) {
  if (contactHref) body = body.replace(/href="https:\/\/wa\.me\/[^"]*"/, `href="${esc(contactHref)}"`);
  if (businessLink) {
    const end = body.lastIndexOf("</div>");
    if (end >= 0) body = body.slice(0, end) + businessLink + body.slice(end);
  }
  const image = `${siteUrl}/assets/og.png`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(description)}">${index ? "" : '<meta name="robots" content="noindex">'}<link rel="canonical" href="${esc(url)}"><meta property="og:type" content="website"><meta property="og:site_name" content="Serve Kuwait"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${image}"><meta name="twitter:card" content="summary_large_image"><link rel="icon" type="image/svg+xml" href="/assets/serve-app-icon.svg"><link rel="preload" href="/fonts/readex-pro-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin><style>${adStyle}</style>${jsonld ? `<script type="application/ld+json">${jsonld}</script>` : ""}</head><body><header><a href="/">${mark}<span><b style="color:#14213D">serve</b> kuwait</span></a></header><main>${body}<p class="trust">Serve Kuwait is free for workers. Never pay anyone to get a job.</p></main></body></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=0, must-revalidate", "x-content-type-options": "nosniff" } });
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
  const phone = !isWorker || canContact ? `<p class="facts">Sample number: ${esc(ad.whatsapp)}</p>` : "";
  const action = isWorker && !canContact
    ? `<a class="btn all" href="/?contact=${encodeURIComponent(ad.id)}&lang=en">Log in to contact</a>`
    : `<span class="btn all" aria-disabled="true">Sample only</span>`;
  const body = `<div class="card"><span class="kind">Sample</span><span class="kind${isWorker ? " s" : ""}">${isWorker ? "Looking for work" : "Hiring"}</span><h1 dir="auto">${esc(ad.job_title)}</h1><div class="meta">${esc(ad.area)} · ${esc(categoriesLabel[ad.category] || ad.category)}</div>${ad.salary ? `<div class="pay">KD ${ad.salary} / month</div>` : ""}${!isWorker && ad.benefits.length ? `<span class="tag">${esc(ad.benefits.map(item => benefitLabel[item]).join(", "))}</span>` : ""}${isWorker && ad.can_transfer ? `<span class="tag">${esc(transferLabel[ad.can_transfer])}</span>` : ""}<p class="d" dir="auto">${esc(ad.description)}</p><div class="facts"><span dir="auto">${esc(ad.poster_name)}</span>${isWorker && ad.age ? ` · Age ${ad.age}` : ""} · ${esc(ad.area)}</div>${phone}<p>${action}</p><a class="btn all" href="/">See all listings</a></div>`;
  const page = detailPage({
    title: `${ad.job_title} · Sample listing · Serve Kuwait`,
    description: `Sample listing only. ${ad.description}`,
    url: `${siteUrl}/a/${encodeURIComponent(ad.id)}`,
    index: false,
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
      verified_at, business_id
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
  const pageText = EMPLOYER_STRINGS[ad.lang] || EMPLOYER_STRINGS.en;
  const url = `${siteUrl}/a/${ad.id}`;
  const benefits = (ad.benefits || []).map(item => benefitLabel[item] || item).join(", ");
  const benefitsText = benefits ? ` + ${benefits}` : "";
  const pay = ad.salary ? `KD ${ad.salary} / month${benefitsText}` : benefits;
  const title = hiring
    ? `${ad.job_title} job in ${ad.area}${ad.salary ? `, KD ${ad.salary}` : ""} · Serve Kuwait`
    : `${ad.job_title} looking for work in ${ad.area} · Serve Kuwait`;
  const description = (hiring ? `${ad.poster_name} is hiring. ` : `${ad.poster_name}${ad.age ? `, ${ad.age}` : ""}. `) +
    (pay ? `${pay}. ` : "") + ad.description.slice(0, 140);
  const message = hiring
    ? `Hi, I saw your job ad on Serve Kuwait: "${ad.job_title}". I'm interested.`
    : `Hi ${ad.poster_name}, I saw your ad on Serve Kuwait. We have a ${ad.job_title} job.`;
  const body = `<div class="card"><span class="kind${hiring ? "" : " s"}">${hiring ? "Hiring" : "Looking for work"}</span><h1 dir="auto">${esc(ad.job_title)}</h1><div class="meta">${esc(ad.area)} · ${esc(categoriesLabel[ad.category] || ad.category)}</div>${pay ? `<div class="pay">${esc(pay)}</div>` : ""}${!hiring && ad.can_transfer ? `<span class="tag">${esc(transferLabel[ad.can_transfer] || "")}</span>` : ""}<p class="d" dir="auto">${esc(ad.description)}</p><div class="facts"><span dir="auto">${esc(ad.poster_name)}</span>${ad.age ? ` · Age ${esc(ad.age)}` : ""}${ad.residency_title ? ` · Residency title: ${esc(ad.residency_title)}` : ""} · +965&nbsp;${esc(ad.whatsapp)}</div><a class="btn wa" href="https://wa.me/965${esc(ad.whatsapp)}?text=${encodeURIComponent(message)}" rel="nofollow">${hiring ? "Message employer on WhatsApp" : "Message on WhatsApp"}</a><a class="btn all" href="/#ad-${esc(ad.id)}">See all on Serve Kuwait</a></div>`;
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
    ? `<a class="btn all" href="/b/${encodeURIComponent(business.slug)}?lang=${encodeURIComponent(ad.lang)}">${esc(pageText.openBusiness)}</a>`
    : undefined;
  const contactHref = hiring && business
    ? `/contact/${ad.id}?text=${encodeURIComponent(message)}`
    : !hiring && canContactWorkers
      ? `/contact/${ad.id}?text=${encodeURIComponent(message)}`
    : undefined;
  let safeBody = body;
  if (!hiring && !canContactWorkers) {
    safeBody = safeBody
      .replace(` · +965&nbsp;${esc(ad.whatsapp)}`, "")
      .replace(/<a class="btn wa" href="https:\/\/wa\.me\/[^"]*" rel="nofollow">Message on WhatsApp<\/a>/,
        `<a class="btn all" href="/?contact=${encodeURIComponent(ad.id)}&lang=${encodeURIComponent(ad.lang)}">Log in to contact</a>`);
  }
  const formattedBody = safeBody
    .replace(`+965&nbsp;${esc(ad.whatsapp)}`, ad.whatsapp ? esc(formatInternationalPhone(ad.whatsapp)) : "")
    .replace(`https://wa.me/965${esc(ad.whatsapp)}?text=`, `https://wa.me/${esc(ad.whatsapp)}?text=`);
  const page = detailPage({
    title, description, url, index: hiring && canonical, body: formattedBody, jsonld: structuredData,
    contactHref, businessLink
  });
  res.writeHead(page.status, Object.fromEntries(page.headers)); res.end(await page.text());
}

async function handleApi(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/ads") {
    const employer = await employers.resolveSession(req);
    const canSeeWorkers = Boolean(employer?.business);
    const rows = await pool.query(`select ${publicListingColumns},
      case when kind = 'hiring' or $1 then whatsapp else null end as whatsapp,
      (select b.slug from businesses b where b.id = ads.business_id) as business_slug
      from ads
      where hidden = false and verified_at is not null and expires_at > now()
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
  if (req.method === "GET" && url.pathname === "/api/config") {
    const result = await pool.query("select require_verification from app_settings where id = 1");
    const requireVerification = result.rows[0]?.require_verification === true;
    return sendJson(res, 200, {
      requireVerification,
      verificationReady: verificationConfigReady(),
      whatsappNumber: verificationConfigReady() ? whatsappDestination(process.env.WHATSAPP_BUSINESS_NUMBER) : ""
    });
  }
  if (req.method === "POST" && url.pathname === "/api/ads") {
    const input = await readJson(req);
    let businessId = null;
    let validationInput = input;
    if (input.kind === "hiring") {
      const employer = await employers.resolveSession(req);
      if (!employer) return sendJson(res, 401, { error: "employer_login_required" });
      if (!employer.business) return sendJson(res, 409, { error: "business_profile_required" });
      businessId = employer.business.id;
      validationInput = {
        ...input,
        area: employer.business.area,
        poster_name: employer.business.name,
        whatsapp: employer.business.whatsapp,
        is_business: true,
        employer_verified_phone: true
      };
    }
    const validated = validateAd(validationInput);
    if (validated.error) return sendJson(res, 400, { error: validated.error });
    const settings = await pool.query("select require_verification from app_settings where id = 1");
    const requiresVerification = settings.rows[0]?.require_verification === true;
    if (requiresVerification && !verificationConfigReady()) return sendJson(res, 503, { error: "verification_unavailable" });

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
      const token = randomUUID();
      const code = requiresVerification ? String(randomInt(0, 1_000_000)).padStart(6, "0") : null;
      const verifiedAt = requiresVerification ? null : new Date();
      const values = [
        id, businessId, validated.ad.kind, validated.ad.lang, validated.ad.category,
        validated.ad.job_title, validated.ad.title, validated.ad.area, validated.ad.salary,
        validated.ad.benefits, validated.ad.can_transfer, validated.ad.residency_title,
        validated.ad.description, validated.ad.poster_name, validated.ad.whatsapp,
        validated.ad.age, token, code, verifiedAt
      ];
      await client.query(`insert into ads
        (id, business_id, kind, lang, category, job_title, title, area, salary, benefits, can_transfer,
         residency_title, description, poster_name, whatsapp, age, delete_token, verify_code, verified_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`, values);
      if (businessId) await client.query("insert into ad_stats (ad_id) values ($1) on conflict (ad_id) do nothing", [id]);
      await client.query("commit");
      return sendJson(res, 201, { id, deleteToken: token, status: requiresVerification ? "pending" : "live", verificationCode: code });
    } catch (error) {
      await client.query("rollback").catch(() => {});
      if (error.code === "23505") return sendJson(res, 409, { error: "duplicate" });
      throw error;
    } finally { client.release(); }
  }

  const route = url.pathname.match(/^\/api\/ads\/([0-9a-f-]{36})\/(status|remove|report)$/i);
  if (route && req.method === "POST") {
    const [, id, action] = route;
    const body = await readJson(req);
    if (action === "status") {
      if (!/^[0-9a-f-]{36}$/i.test(String(body.token || ""))) return sendJson(res, 200, { status: "gone" });
      const result = await pool.query(
        "select case when verified_at is not null then 'live' else 'pending' end as status from ads where id = $1 and delete_token = $2",
        [id, body.token]
      );
      return sendJson(res, 200, { status: result.rows[0]?.status || "gone" });
    }
    if (action === "remove") {
      if (!/^[0-9a-f-]{36}$/i.test(String(body.token || ""))) return sendJson(res, 400, { error: "not_found" });
      const result = await pool.query("delete from ads where id = $1 and delete_token = $2 returning id", [id, body.token]);
      return sendJson(res, 200, { removed: result.rowCount > 0 });
    }
    if (action === "report") {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const ad = await client.query(
          "select id from ads where id = $1 and hidden = false and verified_at is not null and expires_at > now() for update",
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
    where kind = 'hiring' and hidden = false and verified_at is not null and expires_at > now()
    order by created_at desc limit 5000`);
  const canonical = `<url><loc>${rootUrl}</loc><changefreq>hourly</changefreq></url>`;
  const adUrls = rows.rows.map(row => `<url><loc>${rootUrl}a/${row.id}</loc><lastmod>${new Date(row.created_at).toISOString().slice(0, 10)}</lastmod></url>`).join("");
  const businessUrls = (await employers.listBusinessSlugs()).map(row =>
    `<url><loc>${rootUrl}b/${encodeURIComponent(row.slug)}</loc><lastmod>${new Date(row.created_at).toISOString().slice(0, 10)}</lastmod></url>`
  ).join("");
  res.writeHead(200, { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=900", "x-content-type-options": "nosniff" });
  res.end(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${canonical}${adUrls}${businessUrls}</urlset>`);
}

function webhookSignatureOk(raw, signature) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret || !signature?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  let supplied;
  try { supplied = Buffer.from(signature.slice(7), "hex"); } catch { return false; }
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function sendWhatsAppReply(to, text) {
  const graphVersion = process.env.GRAPH_VERSION || "v23.0";
  const response = await fetch(`https://graph.facebook.com/${graphVersion}/${process.env.WHATSAPP_PHONE_ID}/messages`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: text, preview_url: true } })
  });
  if (!response.ok) console.error("WhatsApp reply failed with status", response.status);
}

async function handleInboundMessage(message) {
  const text = message.type === "text" ? (message.text?.body || "") : "";
  const saved = await pool.query(
    "insert into wa_inbox (wamid, from_phone, body, handled) values ($1, $2, $3, null) on conflict (wamid) do nothing returning wamid",
    [message.id, message.from, text]
  );
  if (!saved.rowCount) return;

  const senderPhone = normalizeInternationalPhone(message.from);
  const code = /(?<!\d)(\d{6})(?!\d)/.exec(toLatinDigits(text))?.[1];
  if (!senderPhone || !code) {
    await pool.query("update wa_inbox set handled = 'other' where wamid = $1", [message.id]);
    return;
  }

  const client = await pool.connect();
  let result;
  try {
    await client.query("begin");
    const candidate = await client.query(
      `select id, lang, whatsapp from ads where verify_code = $1 and verified_at is null
       and created_at > now() - interval '24 hours' order by created_at desc limit 1 for update`,
      [code]
    );
    const ad = candidate.rows[0];
    if (!ad) result = { status: "not_found", adId: null, lang: null };
    else if (ad.whatsapp !== senderPhone) result = { status: "wrong_number", adId: ad.id, lang: ad.lang };
    else {
      await client.query(
        "update ads set verified_at = now(), verify_code = null, expires_at = now() + interval '30 days' where id = $1",
        [ad.id]
      );
      result = { status: "verified", adId: ad.id, lang: ad.lang };
    }
    await client.query("update wa_inbox set handled = $2 where wamid = $1", [message.id, result.status]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally { client.release(); }
  const language = replies.verified[result.lang] ? result.lang : "en";
  const link = `${siteUrl}/#ad-${result.adId || ""}`;
  await sendWhatsAppReply(message.from, replies[result.status][language].replace("{url}", link));
}

async function handleWebhook(req, res, url) {
  if (!verificationConfigReady()) return sendText(res, 404, "not found");
  const settings = await pool.query("select require_verification from app_settings where id = 1");
  if (settings.rows[0]?.require_verification !== true) return sendText(res, 404, "not found");
  if (req.method === "GET") {
    const allowed = url.searchParams.get("hub.mode") === "subscribe" &&
      url.searchParams.get("hub.verify_token") === process.env.WHATSAPP_VERIFY_TOKEN;
    return allowed
      ? sendText(res, 200, url.searchParams.get("hub.challenge") || "")
      : sendText(res, 403, "forbidden");
  }
  if (req.method !== "POST") return sendText(res, 405, "method not allowed");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) return sendText(res, 413, "too large");
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  if (!webhookSignatureOk(raw, req.headers["x-hub-signature-256"])) return sendText(res, 401, "bad signature");
  let payload;
  try { payload = JSON.parse(raw.toString("utf8")); }
  catch { return sendText(res, 200, "ok"); }
  const messages = (payload.entry || []).flatMap(entry =>
    (entry.changes || []).flatMap(change => change.value?.messages || []));
  for (const message of messages) {
    try { await handleInboundMessage(message); }
    catch { console.error("WhatsApp message processing failed"); }
  }
  return sendText(res, 200, "ok");
}

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8", ".xml": "application/xml; charset=utf-8"
};

async function serveStatic(res, pathname) {
  const relative = pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1));
  const path = resolve(root, relative);
  if (!path.startsWith(root + sep) && path !== resolve(root, "index.html")) return sendText(res, 400, "bad path");
  try {
    const stat = await import("node:fs/promises").then(fs => fs.stat(path));
    if (!stat.isFile()) return sendText(res, 404, "not found");
    res.writeHead(200, {
      "content-type": mimeTypes[extname(path)] || "application/octet-stream",
      "content-length": stat.size,
      "cache-control": extname(path) === ".woff2" ? "public, max-age=31536000, immutable" : "public, max-age=300",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin"
    });
    createReadStream(path).pipe(res);
  } catch { sendText(res, 404, "not found"); }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname === "/health") {
      await pool.query("select 1");
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname.startsWith("/api/employer/") &&
        await employers.handleApi(req, res, url, readJson)) return;
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    if (url.pathname === "/webhooks/whatsapp") return await handleWebhook(req, res, url);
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
    return await serveStatic(res, url.pathname);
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
