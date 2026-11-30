import { LAUNCH_STRINGS } from "../public/launch-i18n.js";
import { detailPage, escapeHtml } from "./ad-presentation.js";
import { normalizeLanguage } from "../public/config.js";

const texts = language => LAUNCH_STRINGS[language] || LAUNCH_STRINGS.en;

export function privacyPage(language = "en") {
  language = normalizeLanguage(language);
  const text = texts(language);
  const body = `<article class="ad-page-card legal-page"><h1>${escapeHtml(text.privacyTitle)}</h1>
    ${text.privacySections.map(section => `<section class="legal-section"><h2>${escapeHtml(section.title)}</h2><p>${escapeHtml(section.body)}</p></section>`).join("")}
    <a class="text-button back-link" href="/?lang=${language}">${escapeHtml(text.backHome)}</a></article>`;
  return detailPage({ title: `${text.privacyTitle} · Serve Kuwait`, description: text.privacyDescription,
    url: "https://servekuwait.com/privacy", index: true, language, body });
}

export function errorPage(status = 404, language = "en") {
  language = normalizeLanguage(language);
  const text = texts(language);
  const title = status === 404 ? text.notFoundTitle : text.errorTitle;
  const description = status === 404 ? text.notFoundBody : text.errorBody;
  return detailPage({
    title: `${title} · Serve Kuwait`, description, url: "https://servekuwait.com/", index: false, status, language,
    body: `<section class="ad-page-card error-page"><p class="error-number" aria-hidden="true">${status}</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p><a class="btn primary" href="/?lang=${language}">${escapeHtml(text.backHome)}</a></section>`
  });
}
