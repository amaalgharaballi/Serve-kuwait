// Shared Serve Kuwait visual primitives. Safe to use from browser and Node SSR.
import { STRINGS } from "./i18n.js?v=ad-arabic-1";
import { workerProfileFacts } from "./worker-fields.js?v=ad-arabic-1";
import { localizedAdTitle, localizedAdArea, adSalaryLabels } from "./ad-labels.js?v=manual-bilingual-1";
export const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
const esc = escapeHtml;

const iconPaths = {
  all: '<circle cx="12" cy="12" r="8.5"/><path d="M3.8 12h16.4M12 3.5c2.2 2.3 3.2 5.1 3.2 8.5s-1 6.2-3.2 8.5c-2.2-2.3-3.2-5.1-3.2-8.5s1-6.2 3.2-8.5z"/>',
  cafe: '<path d="M5 9h12v6a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5V9zM17 11h2a2 2 0 0 1 0 4h-2M8 4v2M12 3v3"/>',
  kitchen: '<path d="M6 9h12a1 1 0 0 1 1 1v1a5 5 0 0 1-5 5h-4a5 5 0 0 1-5-5v-1a1 1 0 0 1 1-1zM4 11h2M19 11h2M11 5v2M15 4v3"/>',
  cleaning: '<path d="M8 8h8v13H8zM10 8V5h4v3M12 5V3h6l2 2-3 3M10 12h4M10 16h4"/>',
  salon: '<path d="M5 5l14 14M19 5 5 19M5 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM19 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/>',
  shops: '<path d="M5 5h14l1 16H4L5 5zM9 5V3h6v2M9 10h6M9 14h6M9 18h6"/>',
  other: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8 12h8M12 8v8"/>',
  service_crew: '<circle cx="9" cy="8" r="3"/><path d="M3.5 20v-1.5a5.5 5.5 0 0 1 11 0V20M16 5.5a3 3 0 0 1 0 5.8M17 14a4 4 0 0 1 3.5 4v2"/>'
};

export function categoryIcon(category = "other", className = "") {
  const key = ({ shop_sales: "shops" })[category] || category;
  return `<svg class="category-icon ${esc(className)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[key] || iconPaths.other}</svg>`;
}

export function renderTransferBadge(status, language = "en") {
  if (!["ready", "needs_release", "unknown"].includes(status)) return "";
  const strings = STRINGS[language] || STRINGS.en;
  return `<span class="transfer-pill transfer-pill-${esc(status)}">${esc(strings.transferBadge[status])}</span>`;
}

export function ticketTop(ad, language = "en", overrides = {}) {
  const localized = overrides.salaryMissing || ({ en: "Salary not specified", ar: "الراتب غير محدد", ur: "تنخواہ درج نہیں", tl: "Hindi tinukoy ang sahod" })[language] || "Salary not specified";
  const salaryLabel = overrides.salaryLabel || ({ en: "KD / month", ar: "د.ك / شهرياً", ur: "د.ک / ماہ", tl: "KD / buwan" })[language] || "KD / month";
  const strings = STRINGS[language] || STRINGS.en;
  const hasSalary = ad.salary !== null && ad.salary !== undefined && ad.salary !== "";
  const category = strings.cats?.[ad.category] || STRINGS.en.cats?.[ad.category] || ad.category || "";
  const categoryLabel = overrides.categoryLabel || category;
  return `<div class="ticket-top">
    <div class="ticket-pay"><span>${esc(salaryLabel)}</span>${hasSalary ? `<strong>${esc(ad.salary)}</strong>` : `<strong class="ticket-unspecified">${esc(localized)}</strong>`}</div>
    <div class="ticket-category"><span class="dome-icon">${categoryIcon(ad.category)}</span><span>${esc(categoryLabel)}</span></div>
  </div><div class="ticket-perf" aria-hidden="true"></div>`;
}

export function renderAdTicket(ad, {
  language = "en", title = localizedAdTitle(ad, language), area = localizedAdArea(ad.area, language), business = ad.poster_name,
  salaryLabel = adSalaryLabels(language).salaryLabel, salaryMissing = adSalaryLabels(language).salaryMissing, posted = "", sampleLabel = STRINGS[language]?.sampleBadge || STRINGS.en.sampleBadge,
  statusLabel = "", categoryLabel = STRINGS[language]?.cats?.[ad.category] || ad.category || "", href = ""
} = {}) {
  const top = ticketTop(ad, language, { categoryLabel, salaryLabel, salaryMissing });
  const strings = STRINGS[language] || STRINGS.en;
  const benefits = ad.kind === "hiring" ? (ad.benefits || [])
    .map(key => `<span class="listing-chip">${esc(strings.benefits[key] || key)}</span>`).join("") : "";
  const workerFacts = ad.kind === "seeking" ? workerProfileFacts(ad, language)
    .map(fact => `<span class="listing-chip worker-fact-chip">${esc(fact)}</span>`).join("") : "";
  const transfer = ad.kind === "seeking" ? renderTransferBadge(ad.can_transfer, language) : "";
  const time = posted ? `<time>${esc(posted)}</time>` : "";
  const inner = `${top}
  <div class="ticket-bottom"><div class="ticket-copy"><strong>${esc(title)}</strong><span>${esc(business || "")}${business && area ? " · " : ""}${esc(area || "")}</span>${benefits ? `<span class="ticket-benefits">${benefits}</span>` : ""}${workerFacts ? `<span class="worker-ticket-facts">${workerFacts}</span>` : ""}</div>
   <div class="ticket-flags">${ad.is_sample ? `<span class="sample-badge">${esc(sampleLabel)}</span>` : ""}${statusLabel ? `<span class="ticket-status">${esc(statusLabel)}</span>` : ""}${ad.kind !== "seeking" ? time : ""}</div></div>${ad.kind === "seeking" && (transfer || time) ? `<div class="ticket-meta">${transfer}${time}</div>` : ""}${ad.is_sample ? `<span class="sample-card-notice">${esc(strings.sampleOnly || STRINGS.en.sampleOnly)}</span>` : ""}`;
  return href ? `<a class="salary-ticket" href="${esc(href)}" lang="${esc(language)}">${inner}</a>` : `<div class="salary-ticket" lang="${esc(language)}">${inner}</div>`;
}

export function bilingualHeading(en, ar, tag = "h2", className = "") {
  return `<${tag} class="bilingual-heading ${esc(className)}">${bilingualHeadingContent(en, ar)}</${tag}>`;
}

export function bilingualHeadingContent(primary, arabic, primaryLanguage = "en") {
  return `<span class="heading-pair"><span lang="${esc(primaryLanguage)}" dir="${primaryLanguage === "ar" || primaryLanguage === "ur" ? "rtl" : "ltr"}">${esc(primary)}</span><span lang="ar" dir="rtl">${esc(arabic)}</span></span>`;
}

export function domeBand(className = "") {
  return `<div class="dome-band${className ? ` ${esc(className)}` : ""}" aria-hidden="true"></div>`;
}

export function trustFooter(language, text, links = "") {
  const warning = ({
    en: "Never pay anyone to get a job.",
    ar: "لا تدفع لأي شخص للحصول على وظيفة.",
    ur: "نوکری حاصل کرنے کے لیے کسی کو رقم نہ دیں۔",
    tl: "Huwag magbayad kaninuman para makakuha ng trabaho."
  })[language] || "Never pay anyone to get a job.";
  return `<div class="trust-strip"><div class="wrap"><strong>Free for workers. Always.</strong><strong lang="ar" dir="rtl">مجاناً للعمال. دائماً.</strong><small>${esc(warning)}</small></div></div><div class="footer-links">${domeBand("footer-wave")}<div class="wrap">${links}</div></div>`;
}
