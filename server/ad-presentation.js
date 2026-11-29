import { STRINGS } from "../public/i18n.js";
import { formatInternationalPhone } from "../public/phone.js";
import { brandFontHead } from "../public/font-assets.js";
import { LAUNCH_STRINGS } from "../public/launch-i18n.js";

export const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
const esc = escapeHtml;
const translate = (language, key, vars = {}) => String((STRINGS[language] || STRINGS.en)[key] ?? STRINGS.en[key] ?? key)
  .replace(/\{(\w+)\}/g, (match, name) => vars[name] ?? match);

export function pageLanguage(req, fallback = "en") {
  const requested = new URL(req.url, "http://preview.invalid").searchParams.get("lang");
  return Object.hasOwn(STRINGS, requested) ? requested : Object.hasOwn(STRINGS, fallback) ? fallback : "en";
}

export function languageNavigation(path, language) {
  return `<nav class="language-links" aria-label="${esc(translate(language, "language"))}">${[
    ["en", "English"], ["ar", "العربية"], ["ur", "اردو"], ["tl", "Filipino"]
  ].map(([code, label]) => `<a href="${esc(path)}?lang=${code}" lang="${code}"${code === language ? ' aria-current="true"' : ""}>${label}</a>`).join("")}</nav>`;
}

export function siteHeader(language) {
  return `<header><div class="wrap"><a class="logo" href="/?lang=${language}" aria-label="Serve Kuwait"><img src="/assets/dome-s-mark.svg" alt="" width="37" height="28"><span class="wm"><b>serve</b> <span>kuwait</span></span></a></div></header>`;
}

export function adCard(ad, { language = "en", canContact = false, sample = false } = {}) {
  const strings = STRINGS[language] || STRINGS.en;
  const t = (key, vars) => translate(language, key, vars);
  const hiring = ad.kind === "hiring";
  const job = strings.jobs[ad.job_title] || ad.job_title;
  const area = strings.areas[ad.area] || ad.area;
  const chips = [
    ...(ad.salary ? [`<span class="listing-chip salary">${esc(t("payMonth", { n: ad.salary }))}</span>`] : []),
    ...(hiring ? (ad.benefits || []).map(benefit => `<span class="listing-chip">${esc(strings.benefits[benefit] || benefit)}</span>`) : []),
    ...(!hiring && ad.can_transfer ? [`<span class="listing-chip">${esc(strings.transferBadge[ad.can_transfer] || ad.can_transfer)}</span>`] : [])
  ].join("");
  const message = hiring ? t("waMsgHiring", { title: job }) : t("waMsgSeeking", { name: ad.poster_name, cat: job });
  const contact = !canContact
    ? `<a class="btn primary" href="/?contact=${encodeURIComponent(ad.id)}&amp;lang=${language}">${esc(t("loginToContact"))}</a>`
    : sample
      ? `<span class="sample-contact" aria-disabled="true">${esc(t("sampleOnly"))}</span>`
      : `<a class="btn wa" href="https://wa.me/${esc(ad.whatsapp)}?text=${encodeURIComponent(message)}" rel="nofollow">${esc(t(hiring ? "waHiring" : "waSeeking"))}</a>`;
  return `<article class="ad-page-card card">
    <div class="ad-eyebrow"><span>${esc(t(hiring ? "badgeHiring" : "badgeSeeking"))}</span>${sample ? `<span class="sample-badge">${esc(t("sampleBadge"))}</span>` : ""}</div>
    <h1 dir="auto">${esc(job)}</h1>
    <p class="ad-location"><span dir="auto">${esc(ad.poster_name)}</span><span aria-hidden="true"> · </span>${esc(area)}</p>
    ${chips ? `<div class="listing-chips">${chips}</div>` : ""}
    <section class="ad-description" aria-label="${esc(t(hiring ? "fDetailsH" : "fDetailsS"))}"><p dir="auto">${esc(ad.description)}</p></section>
    <div class="ad-facts">${ad.age ? `<span>${esc(t("ageFact", { n: ad.age }))}</span>` : ""}${ad.residency_title ? `<span>${esc(t("residencyFact", { t: ad.residency_title }))}</span>` : ""}${canContact && ad.whatsapp ? `<span dir="ltr">${esc(sample ? t("sampleNumber", { number: ad.whatsapp }) : formatInternationalPhone(ad.whatsapp))}</span>` : ""}</div>
    <div class="acts ad-contact">${contact}</div>
  </article>
  <a class="text-button back-link" href="/?lang=${language}#ad-${esc(ad.id)}">${esc(t("backToList"))}</a>`;
}

export function detailPage({ title, description, url, index, body, jsonld, status = 200, contactHref, businessLink, language = "en", nonce = "", pageClass = "public-ad-page", ogType = "website" }) {
  if (contactHref) body = body.replace(/href="https:\/\/wa\.me\/[^"]*"/, `href="${esc(contactHref)}"`);
  if (businessLink) {
    const end = body.indexOf('<div class="acts ad-contact">');
    body = end >= 0 ? body.slice(0, end) + `<p class="ad-business-link">${businessLink}</p>` + body.slice(end) : body + businessLink;
  }
  const path = new URL(url).pathname;
  const image = `${new URL(url).origin}/assets/og.png`;
  const legal = LAUNCH_STRINGS[language] || LAUNCH_STRINGS.en;
  const html = `<!doctype html><html lang="${language}" dir="${["ar", "ur"].includes(language) ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(description)}">${index ? "" : '<meta name="robots" content="noindex">'}<link rel="canonical" href="${esc(url)}"><meta property="og:type" content="${esc(ogType)}"><meta property="og:site_name" content="Serve Kuwait"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(image)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(description)}"><meta name="twitter:image" content="${esc(image)}"><link rel="icon" type="image/svg+xml" href="/assets/serve-app-icon.svg"><link rel="apple-touch-icon" href="/assets/serve-app-icon.svg"><meta name="theme-color" content="#0E4C92">${brandFontHead(language)}${jsonld ? `<script type="application/ld+json" nonce="${esc(nonce)}">${jsonld}</script>` : ""}</head><body>${siteHeader(language)}<main class="wrap ${esc(pageClass)}">${languageNavigation(path, language)}${body}</main><footer><div class="wrap"><p class="trust">${esc(translate(language, "footer"))}</p><a class="footer-privacy" href="/privacy?lang=${language}">${esc(legal.privacyLink)}</a></div></footer></body></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store, must-revalidate", "x-content-type-options": "nosniff", vary: "Cookie" } });
}
