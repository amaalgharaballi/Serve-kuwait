import { categoryIcon } from "./brand.js?v=retired-samples-1";
import { localizedAdTitle } from "./ad-labels.js?v=retired-samples-1";
import { ACCOUNT_STRINGS } from "./account-i18n.js?v=account-2";

const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const icon = name => {
  const paths = {
    pin:'<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.2"/>',
    phone:'<path d="M7 3h10v18H7z"/><path d="M10 6h4M11 18h2"/>',
    mail:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
    instagram:'<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="12" cy="12" r="3.5"/><path d="M17.5 6.8h.01"/>'
  };
  return `<svg class="account-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
};
export const accountText = (lang, key, vars = {}) => String((ACCOUNT_STRINGS[lang] || ACCOUNT_STRINGS.en)[key] || ACCOUNT_STRINGS.en[key] || key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
const samePhone = (a, b) => String(a || "").replace(/\D/g, "").replace(/^0+/, "") === String(b || "").replace(/\D/g, "").replace(/^0+/, "");
const dateText = (value, lang) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(lang === "ar" ? "ar-KW" : "en-KW", { day:"numeric", month:"short", year:"numeric" }).format(date);
};
const salaryText = (ad, lang) => ad.salary === null || ad.salary === undefined || ad.salary === ""
  ? (lang === "ar" ? "الراتب غير محدد" : "Salary not specified")
  : `${esc(ad.salary)} ${lang === "ar" ? "د.ك / شهرياً" : "KD / month"}`;

function jobCard(ad, { lang, labels, actionAttr, jobLabel, areaLabel }) {
  const hidden = Boolean(ad.hidden), expired = new Date(ad.expires_at).getTime() <= Date.now();
  const status = labels(hidden ? "jobHidden" : expired ? "jobExpired" : "jobLive");
  const title = localizedAdTitle(ad, lang);
  return `<li class="account-ticket account-job-ticket">
    <div class="account-ticket-top"><div class="account-ticket-pay"><span>${salaryText(ad, lang)}</span>${categoryIcon(ad.category, "account-ticket-icon")}</div><span class="ad-status ${hidden || expired ? "inactive" : ""}">${esc(status)}</span></div>
    <div class="account-ticket-title"><a href="/a/${encodeURIComponent(ad.id)}?lang=${encodeURIComponent(lang)}">${esc(title)}</a><span>${esc(areaLabel(ad.area))}</span></div>
    <div class="account-ticket-meta"><span>${esc(accountText(lang, "posted", { date: dateText(ad.created_at, lang) }))}</span>${actionAttr === "employer-action" ? `<span>${esc(accountText(lang, "views", { n: Number(ad.views) || 0 }))}</span><span>${esc(accountText(lang, "taps", { n: Number(ad.contact_taps) || 0 }))}</span>` : ""}</div>
    <div class="account-ticket-actions">
      <button type="button" data-${actionAttr}="edit" data-ad-id="${esc(ad.id)}">${esc(accountText(lang, "edit"))}</button>
      ${!hidden ? `<button type="button" class="account-renew" data-${actionAttr}="renew" data-ad-id="${esc(ad.id)}">${esc(accountText(lang, "renew"))}</button>` : ""}
      <button type="button" class="account-remove" data-${actionAttr}="remove" data-ad-id="${esc(ad.id)}">${esc(accountText(lang, "remove"))}</button>
    </div>
  </li>`;
}

export function renderBusinessAccount({ business, jobs = [], lang = "en", phone = "", email = "", notice = "", labels, areaLabel, jobLabel, phoneFormat, whatsappLoginEnabled = false }) {
  const t = (key, vars) => accountText(lang, key, vars);
  const initials = String(business.name || "").trim().split(/\s+/).slice(0, 2).map(x => x[0] || "").join("").toLocaleUpperCase();
  const whatsappVerified = Boolean(business.whatsapp) && (business.whatsapp_verified === true || samePhone(business.whatsapp, phone));
  const identities = `${email ? `<span class="account-badge" data-account-verified="email">${icon("mail")}${esc(t("verifiedEmail"))}</span>` : ""}${whatsappVerified ? `<span class="account-badge" data-account-verified="whatsapp">${icon("phone")}${esc(t("verifiedWhatsApp"))}</span>` : ""}`;
  const unverified = business.whatsapp && !whatsappVerified;
  const contactRow = (key, glyph, val, link = "") => val ? `<div class="business-detail-row">${icon(glyph)}<span class="detail-label">${esc(t(key))}</span>${link ? `<a dir="ltr" href="${esc(link)}">${esc(val)}</a>` : `<span dir="ltr">${esc(val)}</span>`}</div>` : "";
  const jobRows = jobs.map(job => jobCard(job, { lang, labels, actionAttr:"employer-action", jobLabel, areaLabel })).join("");
  const slug = business.slug || "";
  return `<div class="account-layout account-redesign">
    <section class="business-hero account-hero" aria-label="${esc(t("account"))}">
      <div class="business-avatar" aria-hidden="true">${esc(initials)}</div>
      <div class="business-hero-copy"><p class="account-eyebrow">${esc(t("accountEyebrow"))}</p><h1 dir="auto">${esc(business.name || "")}</h1><p class="business-hero-area">${icon("pin")}${esc(areaLabel(business.area))}</p><div class="account-badges">${identities}</div></div>
      <button type="button" class="post-opening-button" data-employer-action="post">${esc(t("postOpening"))}</button>
    </section>
    <section class="account-card business-details account-details" aria-labelledby="businessDetailsTitle">
      <header class="account-card-heading"><h2 id="businessDetailsTitle">${esc(t("detailsTitle"))}</h2><button type="button" class="text-button" data-employer-action="edit">${esc(t("editProfile"))}</button></header>
      ${business.about ? `<p class="business-about" dir="auto">${esc(business.about)}</p>` : ""}
      <div class="business-detail-list">
        ${contactRow("area","pin",areaLabel(business.area))}
        ${contactRow("whatsapp","phone",phoneFormat(business.whatsapp),business.whatsapp ? `https://wa.me/${String(business.whatsapp).replace(/\D/g,"")}` : "")}
        ${contactRow("email","mail",email,email ? `mailto:${email}` : "")}
        ${business.instagram ? contactRow("instagram","instagram",`@${business.instagram}`,`https://www.instagram.com/${encodeURIComponent(business.instagram)}/`) : ""}
      </div>
      ${unverified && whatsappLoginEnabled ? `<div class="verify-notice account-verification-notice"><p>${esc(t("verifyNotice"))}</p><button type="button" data-employer-action="link-phone">${esc(t("verifyCompact"))}</button></div>` : ""}
      <a class="public-business-button" href="/b/${encodeURIComponent(slug)}?lang=${encodeURIComponent(lang)}">${esc(t("publicPage"))}</a>
    </section>
    <section class="account-jobs" aria-labelledby="businessJobsTitle" aria-describedby="businessJobsCount">
      <div class="account-section-heading"><h2 id="businessJobsTitle">${esc(t("jobs"))}</h2><span id="businessJobsCount">${esc(t("jobCount",{n:jobs.length}))}</span></div>
      ${jobs.length ? `<ul class="account-ticket-list">${jobRows}</ul>` : `<div class="account-empty empty"><div class="empty-dome" aria-hidden="true"><svg viewBox="0 0 64 64"><path d="M12 48V32a20 20 0 0 1 40 0v16M8 48h48M24 48V36a8 8 0 0 1 16 0v12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg></div><h3>${esc(t("noJobsTitle"))}</h3><p>${esc(t("noJobs"))}</p><button type="button" class="primary" data-employer-action="post">${esc(t("postFirst"))}</button></div>`}
    </section>
    ${notice ? `<p class="err account-error" role="status">${esc(notice)} <button type="button" class="text-button" data-employer-action="retry-jobs">${esc(t("retry"))}</button></p>` : ""}
    <div class="account-secondary"><button type="button" class="text-button" data-employer-action="worker-ads">${esc(labels("workerAds"))}</button></div>
    <div class="account-footer"><button type="button" class="text-button quiet" data-employer-action="logout">${esc(t("logout"))}</button></div>
    <section class="account-danger account-danger-zone"><h2>${esc(t("danger"))}</h2><button type="button" class="text-button danger-button" data-employer-action="delete-account">${esc(t("deleteAccount"))}</button></section>
  </div>`;
}

export function renderPersonalAccountDetails({ lang, phone = "", email = "", phoneFormat, whatsappLoginEnabled = false }) {
  const t = (key, vars) => accountText(lang, key, vars);
  const phoneDigits = String(phone || "").replace(/\D/g, "");
  const rows = [
    phone ? `<div class="business-detail-row"><span class="account-detail-icon">${icon("phone")}</span><span class="detail-label">${esc(t("whatsapp"))}</span><span class="account-detail-value"><a dir="ltr" href="https://wa.me/${esc(phoneDigits)}">${esc(phoneFormat(phone))}</a><span class="account-badge" data-account-verified="whatsapp">${icon("phone")}${esc(t("verifiedWhatsApp"))}</span></span></div>` : "",
    email ? `<div class="business-detail-row"><span class="account-detail-icon">${icon("mail")}</span><span class="detail-label">${esc(t("email"))}</span><span class="account-detail-value"><a dir="ltr" href="mailto:${esc(email)}">${esc(email)}</a><span class="account-badge" data-account-verified="email">${icon("mail")}${esc(t("verifiedEmail"))}</span></span></div>` : ""
  ].filter(Boolean).join("");
  return `<section class="account-card account-details personal-account-details" aria-labelledby="personalDetailsTitle">
    <header class="account-card-heading"><h2 id="personalDetailsTitle">${esc(t("accountDetails"))}</h2></header>
    <div class="business-detail-list">${rows}</div>
    <div class="verify-notice account-verification-notice" id="workerPhoneVerificationNotice"${phone || !whatsappLoginEnabled ? " hidden" : ""}>
      <p>${esc(t("verifyAccountPhone"))}</p><div id="workerPhoneVerifySlot"></div>
    </div>
  </section>`;
}

export function renderWorkerAds({ ads, lang, labels, areaLabel, jobLabel }) {
  const t = (key, vars) => accountText(lang, key, vars);
  const jobs = ads.map(ad => jobCard(ad, { lang, labels, actionAttr:"my-ad-action", jobLabel, areaLabel })).join("");
  return ads.length ? jobs : `<li class="account-empty account-worker-empty empty"><div class="empty-dome" aria-hidden="true">${categoryIcon("service_crew")}</div><h2>${esc(t("emptyWorker"))}</h2><p>${esc(t("emptyWorkerBody"))}</p><button type="button" class="primary" data-account-post>${esc(t("postFirst"))}</button></li>`;
}
