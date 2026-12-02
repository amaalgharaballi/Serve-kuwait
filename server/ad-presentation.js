import { workerProfileFacts } from "../public/worker-fields.js";
import { STRINGS } from "../public/i18n.js";
import { displayJobTitle, hasCustomJobTitle } from "../public/job-titles.js";
import { formatInternationalPhone } from "../public/phone.js";
import { brandFontHead } from "../public/font-assets.js";
import { LAUNCH_STRINGS } from "../public/launch-i18n.js";
import { categoryIcon, trustFooter, domeBand, renderTransferBadge } from "../public/brand.js";
import { LANGS, normalizeLanguage } from "../public/config.js";

export const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
const esc = escapeHtml;
const translate = (language, key, vars = {}) => String((STRINGS[language] || STRINGS.en)[key] ?? STRINGS.en[key] ?? key)
  .replace(/\{(\w+)\}/g, (match, name) => vars[name] ?? match);

export function pageLanguage(req, fallback = "en") {
  const requested = new URL(req.url, "http://preview.invalid").searchParams.get("lang");
  return normalizeLanguage(requested, fallback);
}

export function languageNavigation(path, language) {
  return `<nav class="language-links" aria-label="${esc(translate(language, "language"))}">${LANGS
    .map(({ code, name }) => `<a href="${esc(path)}?lang=${code}" lang="${code}"${code === language ? ' aria-current="true"' : ""}>${esc(name)}</a>`).join("")}</nav>`;
}

export function siteHeader(language, path = "/") {
  return `<header><div class="wrap"><a class="logo" href="/?lang=${language}" aria-label="Serve Kuwait"><img src="/assets/dome-s-mark.svg" alt="" width="37" height="28"><span class="wm"><b>serve</b> <span>kuwait</span></span></a><div class="header-actions"><a class="account-link" href="/?account=1&amp;lang=${language}" data-ssr-account>Sign in</a><details class="language-control"><summary>EN · ع</summary>${languageNavigation(path, language)}</details></div></div></header>${domeBand()}`;
}

export function adCard(ad, { language = "en", canContact = false, sample = false } = {}) {
  language = normalizeLanguage(language);
  const strings = STRINGS[language] || STRINGS.en;
  const t = (key, vars) => translate(language, key, vars);
  const hiring = ad.kind === "hiring";
  const job = displayJobTitle(ad, strings.jobs);
  const alternate = hasCustomJobTitle(ad) ? null : (STRINGS[language === "ar" ? "en" : "ar"] || STRINGS.en).jobs[ad.job_title];
  const area = strings.areas[ad.area] || ad.area;
  const salaryMissing = ({ en: "Salary not specified", ar: "الراتب غير محدد", ur: "تنخواہ درج نہیں", tl: "Hindi tinukoy ang sahod" })[language] || "Salary not specified";
  const salaryLabel = ({ en: "KD / month", ar: "د.ك / شهرياً", ur: "د.ک / ماہ", tl: "KD / buwan" })[language] || "KD / month";
  const categoryLabel = strings.cats?.[ad.category] || ad.category;
  const posted = ad.created_at ? new Date(ad.created_at).toLocaleDateString(({en:"en-GB",ar:"ar-KW",ur:"ur-PK",tl:"fil-PH"})[language] || "en-GB", { day:"numeric", month:"short" }) : "";
  const chips = [
    ...workerProfileFacts(ad, language).map(fact => `<span class="listing-chip" dir="auto">${esc(fact)}</span>`),
    ...(hiring ? (ad.benefits || []).map(benefit => `<span class="listing-chip">${esc(strings.benefits[benefit] || benefit)}</span>`) : []),
    ...(!hiring && ad.can_transfer ? [renderTransferBadge(ad.can_transfer, language)] : [])
  ].join("");
  const message = hiring ? t("waMsgHiring", { title: job }) : t("waMsgSeeking", { name: ad.poster_name, cat: job });
  const contact = sample
    ? `<span class="sample-contact" aria-disabled="true">${esc(t("sampleOnly"))}</span>`
    : !canContact
    ? `<a class="btn primary" href="/?contact=${encodeURIComponent(ad.id)}&amp;lang=${language}">${esc(t("loginToContact"))}</a>`
    : sample
      ? `<span class="sample-contact" aria-disabled="true">${esc(t("sampleOnly"))}</span>`
      : `<a class="btn wa" href="https://wa.me/${esc(ad.whatsapp)}?text=${encodeURIComponent(message)}" rel="nofollow">${esc(t(hiring ? "waHiring" : "waSeeking"))}</a>`;
  const warning = ({ en: "Never pay anyone for a job, visa or transfer. Report suspicious ads.", ar: "لا تدفع لأي شخص مقابل وظيفة أو تأشيرة أو تحويل. أبلغ عن الإعلانات المشبوهة.", ur: "نوکری، ویزا یا ٹرانسفر کے لیے کسی کو رقم نہ دیں۔ مشکوک اشتہار کی اطلاع دیں۔", tl: "Huwag magbayad para sa trabaho, visa o transfer. I-report ang kahina-hinalang anunsyo." })[language] || "Never pay anyone to get a job.";
  const aboutLabel = t(hiring ? "fDetailsH" : "fDetailsS");
  const salary = ad.salary === null || ad.salary === undefined ? esc(salaryMissing) : esc(ad.salary);
  const localizedBusiness = `<span class="ad-business-slot" dir="auto">${esc(ad.poster_name)}</span>${area ? `<span class="ad-area">${esc(area)}</span>` : ""}`;
  return `<article class="ad-page-card card">
    <div class="ad-eyebrow">${categoryIcon(ad.category)}<span>${esc(categoryLabel)}</span>${posted ? `<time>${esc(posted)}</time>` : ""}${sample ? `<span class="sample-badge">${esc(t("sampleBadge"))}</span>` : ""}</div>
    <h1 dir="auto">${esc(job)}</h1>
    ${alternate && alternate !== job ? `<p class="ad-alternate" lang="${language === "ar" ? "en" : "ar"}" dir="${language === "ar" ? "ltr" : "rtl"}">${esc(alternate)}</p>` : ""}
    <div class="ad-business-line">${localizedBusiness}<span class="ad-business-slot"></span></div>
    <div class="ad-tear" aria-hidden="true"></div>
    <div class="ad-pay"><span>${esc(salaryLabel)}</span><strong>${salary}</strong></div>
    ${chips ? `<div class="listing-chips">${chips}</div>` : ""}
    ${ad.description ? `<section class="ad-description" aria-label="${esc(aboutLabel)}"><h2>${esc(aboutLabel)}</h2><p dir="auto">${esc(ad.description)}</p></section>` : ""}
    <div class="ad-facts">${ad.age ? `<span>${esc(t("ageFact", { n: ad.age }))}</span>` : ""}${ad.residency_title ? `<span>${esc(t("residencyFact", { t: ad.residency_title }))}</span>` : ""}${!sample && canContact && ad.whatsapp ? `<span dir="ltr">${esc(formatInternationalPhone(ad.whatsapp))}</span>` : ""}</div>
  </article>
  <div class="acts ad-contact">${contact}</div>
  <aside class="warning-box">${esc(warning)}${sample ? "" : ` <a href="/?lang=${encodeURIComponent(language)}#ad-${encodeURIComponent(ad.id)}" data-report-ad="${esc(ad.id)}" aria-live="polite">${esc(t("report"))}</a>`}</aside>
  <a class="text-button back-link" href="/?lang=${language}#ad-${esc(ad.id)}">${esc(t("backToList"))}</a>`;
}

export function detailPage({ title, description, url, index, body, jsonld, status = 200, contactHref, businessLink, language = "en", nonce = "", pageClass = "public-detail-page", ogType = "website" }) {
  language = normalizeLanguage(language);
  if (contactHref) body = body.replace(/href="https:\/\/wa\.me\/[^"]*"/, `href="${esc(contactHref)}"`);
  if (businessLink) {
    const slot = /<span class="ad-business-slot"[^>]*>[\s\S]*?<\/span>/;
    if (slot.test(body)) body = body.replace(slot, businessLink);
    else {
      const contactStart = body.indexOf('<div class="acts ad-contact">');
      body = contactStart >= 0 ? body.slice(0, contactStart) + businessLink + body.slice(contactStart) : body + businessLink;
    }
  }
  const path = new URL(url).pathname;
  const adPage = path.startsWith("/a/") && body.includes('class="ad-page-card');
  const effectivePageClass = adPage ? "public-ad-page" : pageClass === "public-ad-page" ? "public-detail-page" : pageClass;
  const image = `${new URL(url).origin}/assets/og.png`;
  const legal = LAUNCH_STRINGS[language] || LAUNCH_STRINGS.en;
  const rulesTitle = translate(language, "rulesTitle");
  const rulesList = translate(language, "rules").split("\n").map(rule => `<li>${esc(rule)}</li>`).join("");
  const footerLinks = `<details><summary>${esc(rulesTitle)}</summary><ul>${rulesList}</ul></details><a class="footer-privacy" href="/privacy?lang=${language}">${esc(legal.privacyLink)}</a>`;
  const html = `<!doctype html><html lang="${language}" dir="${["ar", "ur"].includes(language) ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(description)}">${index ? "" : '<meta name="robots" content="noindex">'}<link rel="canonical" href="${esc(url)}"><meta property="og:type" content="${esc(ogType)}"><meta property="og:site_name" content="Serve Kuwait"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(image)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(description)}"><meta name="twitter:image" content="${esc(image)}"><link rel="icon" type="image/svg+xml" href="/assets/serve-app-icon.svg"><link rel="apple-touch-icon" href="/assets/serve-app-icon.svg"><meta name="theme-color" content="#0E4C92">${brandFontHead(language)}${jsonld ? `<script type="application/ld+json" nonce="${esc(nonce)}">${jsonld}</script>` : ""}</head><body>${siteHeader(language, path)}<main class="wrap ${esc(effectivePageClass)}">${body}</main><footer>${trustFooter(language, translate(language, "footer"), footerLinks)}</footer><script type="module" src="/public-page.js?v=brand-1"></script></body></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store, must-revalidate", "x-content-type-options": "nosniff", vary: "Cookie" } });
}
