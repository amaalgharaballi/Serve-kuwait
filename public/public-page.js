import { requestApi } from "./api.js?v=brand-1";
import { STRINGS } from "./i18n.js?v=ad-arabic-1";

const language = () => document.documentElement.lang;
const messages = () => STRINGS[language()] || STRINGS.en;

const accountLink = document.querySelector("[data-ssr-account]");
if (accountLink) {
  requestApi("/api/account/me").then(account => {
    accountLink.textContent = account.authenticated ? messages().myAccount : messages().signIn;
  }).catch(() => {});
}

document.addEventListener("click", async event => {
  const reportLink = event.target.closest("[data-report-ad]");
  if (!reportLink) return;
  event.preventDefault();
  if (reportLink.getAttribute("aria-disabled") === "true") return;
  reportLink.setAttribute("aria-disabled", "true");
  try {
    await requestApi(`/api/ads/${encodeURIComponent(reportLink.dataset.reportAd)}/report`, "POST", {});
    reportLink.textContent = messages().reported;
    reportLink.removeAttribute("href");
  } catch {
    reportLink.setAttribute("aria-disabled", "false");
    reportLink.textContent = messages().eGeneric || STRINGS.en.eGeneric;
  }
});
