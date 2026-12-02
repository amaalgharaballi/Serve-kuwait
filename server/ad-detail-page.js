// Complete page assembly lives in one module with explicit dependencies.
// Keep legacy single-language values usable when bilingual versions are absent.
import { adCard, detailPage, escapeHtml } from "./ad-presentation.js";
import { EMPLOYER_STRINGS } from "../public/employer-i18n.js";
import { STRINGS } from "../public/i18n.js";
import { adPageMetadata, localizedAdNote, localizedAdTitle } from "../public/ad-labels.js";
import { normalizeLanguage } from "../public/config.js";

const siteUrl = "https://servekuwait.com";
const canonicalHosts = new Set(["servekuwait.com", "www.servekuwait.com"]);

export function adDetailPage(ad, { language = ad.lang, hostname = "", business = null, canContactWorkers = false, nonce = "" } = {}) {
  language = normalizeLanguage(language);
  const hiring = ad.kind === "hiring";
  const strings = STRINGS[language] || STRINGS.en;
  const pageText = EMPLOYER_STRINGS[language] || EMPLOYER_STRINGS.en;
  const metadata = adPageMetadata(ad, language);
  const jobLabel = localizedAdTitle(ad, language);
  const url = `${siteUrl}/a/${encodeURIComponent(ad.id)}`;
  const message = (hiring ? strings.waMsgHiring : strings.waMsgSeeking)
    .replace("{title}", jobLabel).replace("{name}", ad.poster_name).replace("{cat}", jobLabel);
  const body = adCard(ad, { language, canContact: hiring || canContactWorkers });
  let structuredData;
  if (hiring) {
    const benefits = (ad.benefits || []).map(item => strings.benefits[item] || item).join(language === "ar" ? "، " : ", ");
    const job = {
      "@context": "https://schema.org/", "@type": "JobPosting",
      title: jobLabel,
      description: `<p>${escapeHtml(localizedAdNote(ad, language))}</p>${benefits ? `<p>${escapeHtml(strings.fProvided)}: ${escapeHtml(benefits)}</p>` : ""}`,
      identifier: { "@type": "PropertyValue", name: "Serve Kuwait", value: ad.id },
      datePosted: ad.created_at, validThrough: ad.expires_at,
      hiringOrganization: { "@type": "Organization", name: ad.poster_name },
      jobLocation: { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: ad.area, addressCountry: "KW" } },
      directApply: false, url
    };
    if (ad.salary) job.baseSalary = { "@type": "MonetaryAmount", currency: "KWD", value: { "@type": "QuantitativeValue", value: ad.salary, unitText: "MONTH" } };
    structuredData = JSON.stringify(job).replace(/</g, "\\u003c");
  }
  const businessLink = business
    ? `<a href="/b/${encodeURIComponent(business.slug)}?lang=${encodeURIComponent(language)}">${escapeHtml(pageText.openBusiness)}</a>`
    : undefined;
  const contactHref = (hiring && business) || (!hiring && canContactWorkers)
    ? `/contact/${encodeURIComponent(ad.id)}?text=${encodeURIComponent(message)}`
    : undefined;
  return detailPage({
    ...metadata, url, index: hiring && canonicalHosts.has(hostname.toLowerCase()),
    body, jsonld: structuredData, contactHref, businessLink, language, nonce
  });
}
