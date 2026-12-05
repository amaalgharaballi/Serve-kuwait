// Serve Kuwait — page logic. Settings live in config.js, text in i18n.js.
import { CATEGORIES, TRANSFER, BENEFITS, AREAS, LANGS, FEE_PATTERN, OUT_OF_SCOPE, normalizeLanguage } from "./config.js?v=custom-title-1";
import { STRINGS } from "./i18n.js?v=hiring-audit-1";
import { CUSTOM_JOB_TITLE, hasCustomJobTitle } from "./job-titles.js?v=custom-title-1";
import { createEmployerUi } from "./employer.js?v=retired-samples-1";
import { adActions, clearInlineErrors, initializeActionMenus, showInlineError } from "./presentation.js?v=calm-design-1";
import { ensureBrandFontPreloads } from "./font-assets.js?v=account-2";
import { requestApi } from "./api.js?v=launch-2";
import { categoryIcon, renderAdTicket, bilingualHeadingContent, renderTransferBadge } from "./brand.js?v=retired-samples-1";
import { localizedAdTitle, localizedAdResidency, localizedAdNote, adPostedTime } from "./ad-labels.js?v=retired-samples-1";
import { createBilingualEditor } from "./bilingual-editor.js?v=manual-bilingual-2";
import { bilingualIssue } from "./bilingual-text.js?v=manual-bilingual-2";
import { createHiringForm, hiringProblems } from "./hiring-form.js?v=hiring-audit-1";
import { EXPERIENCE_BANDS, SPOKEN_LANGUAGES } from "./worker-fields.js?v=ad-arabic-1";
import { WORKER_FLOW_STRINGS } from "./worker-flow-i18n.js?v=whatsapp-consent-1";
import { triggerDomeSuccess } from "./page-behavior.js?v=brand-2";
import { LAUNCH_STRINGS } from "./launch-i18n.js?v=launch-2";
import { renderWorkerAds, renderPersonalAccountDetails, accountText } from "./account-view.js?v=retired-samples-1";
import { confirmAction } from "./confirmation.js?v=centered-modal-1";
import {
  composeInternationalPhone,
  countryByDialCode,
  formatInternationalPhone,
  initializePhoneControl,
  isValidInternationalPhone,
  splitInternationalPhone
} from "./phone.js?v=launch-2";
const $ = id => document.getElementById(id);
initializeActionMenus();
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } },
                set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
                remove: k => { try { localStorage.removeItem(k); } catch {} } };

const state = { loaded: false, lang: "en", kind: "seeking", formKind: "seeking", cat: "", q: "", open: null, pendingContactId: null, ads: [], reported: new Set(), lastAd: null, editingAdId: null, myAds: [], workerAuthVisible: false, workerOtpSent: false, workerOtpPhone: "", workerOtpEmail: "", workerMethod: "phone", workerStep: 0, workerExperience: null, workerLanguages: [] };
const bilingualEditor = createBilingualEditor({ form: $("form"), getLanguage: () => state.lang });
let hiringIssues = [];
const api = requestApi;

const baseUrl = () => location.href.split("#")[0];
function note(msg) { $("notice").textContent = msg || ""; $("notice").hidden = !msg; }

function clearValidationErrors(form) {
  clearInlineErrors(form);
  form?.querySelectorAll('[aria-invalid="true"]').forEach(field => field.removeAttribute("aria-invalid"));
  form?.querySelectorAll(".field-invalid").forEach(field => field.classList.remove("field-invalid"));
}

function markInvalidField(form, fieldName, message = "") {
  if (!form || !fieldName) return;
  if (showBilingualError(fieldName, message)) return true;
  const aliases = {
    salary: state.formKind === "hiring" ? "salary_h" : "salary_s",
    whatsapp: "contact_number",
    phone_country: "phone_country",
    poster_name: "poster_name",
    can_transfer: "can_transfer",
    is_business: "isBusiness",
    no_fees: "noFees",
    in_kuwait: "inKuwait"
  };
  let name = aliases[fieldName] || fieldName;
  if (fieldName === "job_title" && customJobSelected(form)) name = "job_other";
  let target = fieldName === "benefits"
    ? form.querySelector("#benefitBoxes input")
    : form.elements.namedItem(name);
  if (target && !target.nodeType && target.length) target = target[0];
  if (target?.closest?.("[hidden]")) {
    const summary = $("hiringBusinessSummary");
    target = !summary.hidden ? summary : null;
  }
  if (!target) return false;
  target.setAttribute("aria-invalid", "true");
  const group = target.closest?.("label") || target.closest?.("fieldset") || target;
  group.classList.add("field-invalid");
  if (message) showInlineError(target, message);
  if (target === $("hiringBusinessSummary")) target.tabIndex = -1;
  target.focus?.({ preventScroll: true });
  target.scrollIntoView?.({ block: "center", behavior: "smooth" });
  return true;
}

function showBilingualError(field, message) {
  if (!/^(title|note)_(en|ar)$/.test(field || "")) return false;
  const worker = state.formKind === "seeking";
  if (worker) {
    state.workerStep = field.startsWith("title_") ? 0 : 1;
    renderWorkerFlow();
    $("workerStepError").textContent = message;
  }
  const input = bilingualEditor.target(field, worker);
  if (!input) return false;
  input.setAttribute("aria-invalid", "true");
  showInlineError(input, message);
  input.focus({ preventScroll: true });
  input.scrollIntoView({ block: "center", behavior: "smooth" });
  return true;
}

function showFormError(form, field, key, vars = {}) {
  clearValidationErrors(form);
  const message = t(key, vars);
  $("err").textContent = markInvalidField(form, field, message) ? "" : message;
}

// ---------- language ----------
const langInfo = () => LANGS.find(l => l.code === state.lang) || LANGS[0];
const t = (key, vars) => String(STRINGS[state.lang]?.[key] ?? STRINGS.en[key] ?? LAUNCH_STRINGS[state.lang]?.[key] ?? LAUNCH_STRINGS.en[key] ?? key)
  .replace(/\{(\w+)\}/g, (m, k) => vars?.[k] ?? m);
const catLabel = k => STRINGS[state.lang]?.cats?.[k] ?? STRINGS.en.cats[k] ?? k;
const areaLabel = k => STRINGS[state.lang]?.areas?.[k] ?? k;
const jobLabel = k => STRINGS[state.lang]?.jobs?.[k] ?? k;
const adJobLabel = ad => localizedAdTitle(ad, state.lang);
const customJobSelected = (form = $("form")) => form.elements.category.value === "other" ||
  form.elements.job_title.value === CUSTOM_JOB_TITLE;
const sub = (group, k) => STRINGS[state.lang]?.[group]?.[k] ?? STRINGS.en[group]?.[k] ?? k;
const wt = (key, vars = {}) => String(WORKER_FLOW_STRINGS[state.lang]?.[key] ?? WORKER_FLOW_STRINGS.en[key] ?? t(key))
  .replace(/\{(\w+)\}/g, (match, name) => vars[name] ?? match);
const CAT_KEYS = CATEGORIES.map(c => c.key);
const titlesOf = key => CATEGORIES.find(c => c.key === key)?.titles ?? [];
const benefitsText = list => (list || []).map(b => sub("benefits", b)).join(t("listSep"));
const employerUi = createEmployerUi({
  root: $("employerContent"),
  screenRoot: $("businessContent"),
  dialog: $("employerDialog"),
  dialogTitle: $("employerDialogTitle"),
  api,
  getLanguage: () => state.lang,
  areaOptions: () => AREAS,
  areaLabel,
  jobLabel,
  onPostJob: beginNewHiring,
  onReady: intent => intent === "worker" ? beginNewHiring() : enterWorkerView(intent),
  onClose: (intent, business) => { if (intent === "worker" && !business) enterFindJob(); },
  onLogout: enterFindJob,
  onEditAd: beginEditingAd,
  onWorkerAds: openMyAds,
  onShowBusiness: () => show("business"),
  onBrowse: () => show("browse"),
  onAccountReady: business => business ? employerUi.open("manage") : openMyAds(),
  onAccountChange: updateAccountButton
});
const hiringForm = createHiringForm({
  form: $("form"), getLanguage: () => state.lang, getBusiness: () => employerUi.business,
  getCustom: customJobSelected, bilingualEditor, onEditBusiness: () => openEmployer("manage"),
  onChange: () => {
    if (hiringIssues.length) hiringIssues = hiringProblems(collectAd(), $("form"));
    renderForm();
  }
});

function pickLang() {
  const codes = LANGS.map(l => l.code);
  let fromUrl = null;
  try { fromUrl = new URLSearchParams(location.search).get("lang"); } catch {}
  if (fromUrl !== null) return normalizeLanguage(fromUrl);
  const saved = store.get("sk-lang");
  if (saved) return normalizeLanguage(saved);
  for (const n of navigator.languages || [navigator.language || "en"]) {
    const c = n.toLowerCase().split("-")[0];
    if (c === "fil" && codes.includes("tl")) return "tl";
    if (codes.includes(c)) return c;
  }
  return "en";
}

function ago(d) {
  return adPostedTime(d, state.lang);
}

function ensureFont(code) {
  ensureBrandFontPreloads(code);
}

function applyLang() {
  const L = langInfo();
  ensureFont(L.code);
  document.documentElement.lang = L.code;
  document.documentElement.dir = L.dir;
  $("lang").value = L.code;
  $("lang").setAttribute("aria-label", t("language") + " · EN · ع");
  $("closeEmployerDialog").setAttribute("aria-label", employerUi.text("close"));
  document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });
  $("wmA").textContent = t("brandA"); $("wmB").textContent = t("brandB");
  $("roleJob").textContent = t("roleJob");
  $("roleWorker").textContent = t("roleWorker");
  $("q").placeholder = t("search"); $("q").setAttribute("aria-label", t("search"));
  $("clear").textContent = t("clear");
  $("workerLogout").textContent = employerUi.text("logout");
  updateAccountButton();
  $("rules").innerHTML = t("rules").split("\n").map(r => `<li>${esc(r)}</li>`).join("");
  const privacy = $("privacyLink");
  if (privacy) { privacy.textContent = LAUNCH_STRINGS[state.lang]?.privacyLink || LAUNCH_STRINGS.en.privacyLink; privacy.href = `/privacy?lang=${encodeURIComponent(state.lang)}`; }
  const f = $("form").elements;
  const keep = { cat: f.category.value, job: f.job_title.value, area: f.area.value,
    ben: BENEFITS.filter(b => f["b_" + b]?.checked), tr: f.can_transfer?.value || "" };
  fillSelect(f.category, CAT_KEYS, catLabel, null); f.category.value = keep.cat;
  fillJobs(keep.cat); f.job_title.value = keep.job;
  fillSelect(f.area, AREAS, areaLabel, null); f.area.value = keep.area;
  $("benefitBoxes").innerHTML = BENEFITS.map(b => `<label><input type="checkbox" name="b_${b}"${keep.ben.includes(b) ? " checked" : ""}><span class="cap">${esc(sub("benefits", b))}</span></label>`).join("");
  $("transferRadios").innerHTML = TRANSFER.map(v => `<label><input type="radio" name="can_transfer" value="${v}"${keep.tr === v ? " checked" : ""}><span class="transfer-option-copy">${esc(sub("transfer", v))}</span></label>`).join("");
  const formKind = state.formKind;
  renderSide();
  if (!$("post").hidden) state.formKind = formKind;
  renderForm(); render(); renderMyAds(); employerUi.render();
  updateBilingualHeadings();
  $("footerWarning").textContent = footerWarning(state.lang);
  if (!$("done").hidden && state.lastAd) renderDone();
}

function footerWarning(language) {
  return ({ en: "Never pay anyone to get a job.", ar: "لا تدفع لأي شخص للحصول على وظيفة.", ur: "نوکری حاصل کرنے کے لیے کسی کو رقم نہ دیں۔", tl: "Huwag magbayad kaninuman para makakuha ng trabaho." })[language] || "Never pay anyone to get a job.";
}

function updateBilingualHeadings() {
  const pairs = [
    ["workSectionTitle", "The work", "العمل"],
    ["detailsSectionTitle", "Details & pay", "التفاصيل والأجر"],
    ["youSectionTitle", "About you", "عنّك"],
    ["confirmSectionTitle", "Before you post", "قبل النشر"],
    ["fTitle", state.formKind === "hiring" ? "Post a job opening" : "Post that you're looking for work", state.formKind === "hiring" ? "نشر فرصة عمل" : "أنشر أنني أبحث عن عمل"],
    ["myAdsTitle", state.myAds.length ? "Your ads" : "My ads", state.myAds.length ? "إعلاناتك" : "إعلاناتي"]
  ];
  for (const [id, english, arabic] of pairs) {
    const node = $(id);
    if (!node || node.closest("[hidden]")) continue;
    const localized = node.dataset.i18n ? t(node.dataset.i18n) : node.textContent;
    node.innerHTML = bilingualHeadingContent(english, arabic) +
      (state.lang === "en" || state.lang === "ar" || !localized ? "" : `<span class="heading-localized" lang="${esc(state.lang)}" dir="${langInfo().dir}">${esc(localized)}</span>`);
  }
}

function fillJobs(cat) {
  const sel = $("form").elements.job_title, other = cat === "other";
  sel.dataset.formKind = state.formKind;
  const otherInput = $("form").elements.job_other;
  $("jobSelRow").hidden = other; $("jobOtherRow").hidden = !other;
  sel.required = state.formKind === "hiring" && !other;
  otherInput.required = state.formKind === "hiring" && other;
  $("form").elements.job_other.placeholder = t("fJobOtherPh");
  if (other) { sel.innerHTML = ""; sel.disabled = true; return; }
  if (!cat) { sel.innerHTML = `<option value="" disabled selected>${esc(t("choose"))}</option>`; sel.disabled = true; return; }
  fillSelect(sel, titlesOf(cat), jobLabel, null); sel.disabled = false;
  sel.add(new Option(wt("somethingElse"), CUSTOM_JOB_TITLE));
}

function fillSelect(sel, keys, label, allText) {
  sel.innerHTML = (allText !== null ? `<option value="">${esc(allText)}</option>` : `<option value="" disabled selected>${esc(t("choose"))}</option>`) +
    keys.map(k => `<option value="${esc(k)}">${esc(label(k))}</option>`).join("");
}

const workerOptionalFieldNodes = [
  $("areaField"),
  $("form").elements.salary_s.closest("label"),
  $("legacyWorkerSection").querySelector(".radios"),
  $("form").elements.residency_title.closest("label"),
  $("form").elements.age.closest("label")
];
const workerOptionalPlaceholders = workerOptionalFieldNodes.map(node => {
  const placeholder = document.createComment("worker optional field position");
  node.parentNode.insertBefore(placeholder, node);
  return placeholder;
});
workerOptionalFieldNodes.forEach(node => $("workerExtraFields").append(node));
const workerContactNodes = [$("accountPhoneSummary"), $("workerContactField")];
const workerContactPlaceholders = workerContactNodes.map(node => {
  const placeholder = document.createComment("worker contact field position");
  node.parentNode.insertBefore(placeholder, node);
  return placeholder;
});
workerContactNodes.forEach(node => $("workerContactSlot").append(node));
const workerAuthNode = $("workerInlineAuth");
const workerAuthPlaceholder = document.createComment("worker authentication position");
workerAuthNode.parentNode.insertBefore(workerAuthPlaceholder, workerAuthNode);
const workerOtpActionNodes = [$("workerSendCode"), $("workerVerifyPublish")];
const workerOtpActionPlaceholders = workerOtpActionNodes.map(node => {
  const placeholder = document.createComment("worker otp action position");
  node.parentNode.insertBefore(placeholder, node);
  return placeholder;
});
workerOtpActionNodes.forEach(node => $("workerStepActions").append(node));

function restoreWorkerOptionalFields() {
  workerOptionalFieldNodes.forEach((node, index) => workerOptionalPlaceholders[index].after(node));
  workerContactNodes.forEach((node, index) => workerContactPlaceholders[index].after(node));
  workerAuthPlaceholder.after(workerAuthNode);
  workerOtpActionNodes.forEach((node, index) => workerOtpActionPlaceholders[index].after(node));
}

function renderWorkerFlow() {
  const form = $("form"), flow = $("workerFlow");
  const active = state.formKind === "seeking";
  flow.hidden = !active;
  form.classList.toggle("worker-flow-active", active);
  ["legacyWorkSection", "legacyDetailsSection", "legacyWorkerSection", "legacyConfirmSection"].forEach(id => { $(id).hidden = active || id === "legacyWorkerSection"; });
  if (!active) {
    form.elements.contact_number.required = false;
    restoreWorkerOptionalFields();
    return;
  }
  workerOptionalFieldNodes.forEach(node => $("workerExtraFields").append(node));
  workerContactNodes.forEach(node => $("workerContactSlot").append(node));
  $("workerAuthSlot").append(workerAuthNode);
  workerOtpActionNodes.forEach(node => $("workerStepActions").append(node));
  const step = Math.max(0, Math.min(2, state.workerStep));
  form.elements.contact_number.required = active && step === 2 && !$("workerContactField").hidden;
  clearInlineErrors(flow);
  flow.querySelectorAll('[aria-invalid="true"]').forEach(field => field.removeAttribute("aria-invalid"));
  document.querySelectorAll("[data-worker-step]").forEach(section => {
    section.hidden = Number(section.dataset.workerStep) !== step;
  });
  $("workerStepCount").textContent = wt("stepCount", { n: step + 1 });
  flow.querySelector(".worker-progress").setAttribute("aria-label", wt("progressLabel"));
  $("workerStepTitle").textContent = WORKER_FLOW_STRINGS[state.lang].stepNames[step];
  $("workerProgressFill").style.transformOrigin = state.lang === "ar" ? "right center" : "left center";
  $("workerProgressFill").style.transform = `scaleX(${(step + 1) / 3})`;
  $("workerStepHeading").textContent = wt("workHeading");
  $("workerStepHint").textContent = wt("workHint");
  $("workerAboutHeading").textContent = wt("aboutHeading");
  $("workerContactHeading").textContent = wt("contactHeading");
  $("workerContactHint").textContent = wt("contactHint");
  $("workerWhatsAppOptInText").textContent = wt("whatsappOptIn");
  $("workerJobsHeading").textContent = wt("chooseJob");
  $("workerOtherLabel").textContent = wt("otherLabel");
  $("workerOtherInput").placeholder = wt("otherPlaceholder");
  $("workerNameLabel").textContent = wt("name");
  $("workerExperienceLegend").textContent = wt("experience");
  $("workerLanguagesLegend").textContent = wt("languages");
  $("workerNoteLabel").textContent = wt("note");
  $("workerNoteInput").placeholder = wt("notePlaceholder");
  $("workerExtraSummary").textContent = wt("optionalDetails");
  $("workerInKuwaitText").textContent = t("cInKuwait");
  $("workerStepBack").textContent = wt("back");
  $("workerStepBack").hidden = step === 0;
  $("workerStepNext").textContent = step === 2 ? wt("publish") : wt("next");
  $("workerStepNext").hidden = step === 2 && state.workerAuthVisible;
  $("workerStepError").textContent = "";
  $("workerCategories").setAttribute("aria-label", wt("workHeading"));
  $("workerCategories").innerHTML = CATEGORIES.map(category => {
    const selected = form.elements.category.value === category.key;
    return `<button type="button" class="worker-category-tile" data-worker-category="${esc(category.key)}" aria-pressed="${selected}">${categoryIcon(category.key)}<span>${esc(catLabel(category.key))}</span></button>`;
  }).join("");
  const category = form.elements.category.value;
  $("workerJobsWrap").hidden = !category;
  $("workerOtherWrap").hidden = !customJobSelected(form);
  if (category && category !== "other") {
    $("workerJobs").innerHTML = titlesOf(category).map(title =>
      `<button type="button" class="worker-job-tile" data-worker-job="${esc(title)}" aria-pressed="${form.elements.job_title.value === title}">${esc(jobLabel(title))}</button>`
    ).join("") + `<button type="button" class="worker-job-tile" data-worker-job="${CUSTOM_JOB_TITLE}" aria-pressed="${form.elements.job_title.value === CUSTOM_JOB_TITLE}">${esc(wt("somethingElse"))}</button>`;
  } else $("workerJobs").innerHTML = "";
  $("workerOtherInput").value = form.elements.job_other.value || "";
  const translatedBands = WORKER_FLOW_STRINGS[state.lang].experienceBands;
  const selectedBands = EXPERIENCE_BANDS;
  $("workerExperienceChoices").innerHTML = selectedBands.map((band, index) =>
    `<button type="button" class="worker-choice" data-experience="${esc(band)}" aria-pressed="${state.workerExperience === band}">${esc(translatedBands[index])}</button>`
  ).join("");
  $("workerLanguageChoices").innerHTML = SPOKEN_LANGUAGES.map(language =>
    `<button type="button" class="worker-choice" data-language="${esc(language.code)}" aria-pressed="${state.workerLanguages.includes(language.code)}">${esc(language[state.lang])}</button>`
  ).join("");
  $("workerNameInput").value = $("form").elements.poster_name.value || "";
  $("workerNoteInput").value = $("form").elements.description.value || "";
  $("workerInKuwait").checked = $("form").elements.inKuwait.checked;
  $("workerStepNext").setAttribute("aria-label", wt(step === 2 ? "publish" : "next"));
  bilingualEditor.render();
  updateWorkerPreview();
}

function updateWorkerPreview() {
  if (state.formKind !== "seeking" || !$("workerPreview")) return;
  const form = $("form");
  const category = form.elements.category.value || "other";
  const jobTitle = customJobSelected(form) ? bilingualEditor.original("title") : (form.elements.job_title.value || "");
  const area = form.elements.area.value || "";
  const salary = form.elements.salary_s.value ? Number(form.elements.salary_s.value) : null;
  const previewAd = {
    ...bilingualEditor.collect(customJobSelected(form)),
    kind: "seeking", category, job_title: jobTitle || wt("noJobPreview"), job_title_custom: customJobSelected(form), salary,
    poster_name: $("workerNameInput").value.trim() || wt("noNamePreview"),
    area, experience_band: state.workerExperience, languages_spoken: state.workerLanguages
  };
  $("workerPreview").innerHTML = `<p class="worker-preview-label">${esc(wt("previewTitle"))}</p>${renderAdTicket(previewAd, {
    language: state.lang, title: adJobLabel(previewAd), business: previewAd.poster_name,
    area: area ? areaLabel(area) : "", categoryLabel: category === "other" ? catLabel("other") : catLabel(category),
    salaryLabel: state.lang === "ar" ? "د.ك / شهرياً" : "KD / month",
    salaryMissing: state.lang === "ar" ? "الراتب غير محدد" : "Salary not specified"
  })}${bilingualEditor.original("note") ? `<p class="worker-preview-note" dir="auto">${esc(localizedAdNote({ ...previewAd, description: bilingualEditor.original("note") }, state.lang))}</p>` : ""}`;
}

function focusWorkerError(step, field, key) {
  if (field === "job_title" && customJobSelected()) field = "job_other";
  state.workerStep = step;
  renderWorkerFlow();
  const country = countryByDialCode($("form").elements.contact_country.value);
  const message = wt(key, { digits: country.length, code: country.dialCode }) || t(key);
  $("workerStepError").textContent = message;
  const map = {
    category: $("workerCategories"), job_title: $("workerJobs"), job_other: $("workerOtherInput"),
    poster_name: $("workerNameInput"), description: $("workerNoteInput"), age: $("form").elements.age,
    in_kuwait: $("workerInKuwait"), contact_number: $("workerContactNumber"), whatsapp: $("workerContactNumber"),
    experience_band: $("workerExperienceChoices"), languages_spoken: $("workerLanguageChoices"),
    area: $("form").elements.area, salary: $("form").elements.salary_s,
    residency_title: $("form").elements.residency_title, can_transfer: $("transferRadios")
  };
  const target = map[field] || $("workerStepError");
  const focusTarget = target?.matches?.("button,input,select,textarea") ? target
    : target?.querySelector?.("button,input,select,textarea") || target;
  if (target?.closest?.("details")) target.closest("details").open = true;
  focusTarget?.setAttribute?.("aria-invalid", "true");
  if (field && target !== $("workerStepError")) {
    const inline = document.createElement("p");
    inline.id = "worker-field-message";
    inline.className = "field-error worker-field-error";
    inline.textContent = message;
    (target.closest("label") || target).after(inline);
    focusTarget?.setAttribute("aria-describedby", inline.id);
  }
  if (focusTarget && !focusTarget.matches("button,input,select,textarea")) focusTarget.tabIndex = -1;
  focusTarget?.focus?.({ preventScroll: true });
  target?.scrollIntoView?.({ block: "center", behavior: "smooth" });
}

function validateWorkerStep(step) {
  clearValidationErrors($("form"));
  const versions = bilingualEditor.collect(customJobSelected());
  const problem = bilingualIssue({ ...versions, kind: "seeking" }, { custom: customJobSelected(), feePattern: FEE_PATTERN, scopePattern: OUT_OF_SCOPE });
  if (problem && step === (problem.field.startsWith("title_") ? 0 : 1)) {
    showBilingualError(problem.field, t(problem.error)); return false;
  }
  const form = $("form");
  if (step === 0) {
    if (!form.elements.category.value) return focusWorkerError(0, "category", "eCategory"), false;
    if (customJobSelected(form)) {
      form.elements.job_other.value = bilingualEditor.original("title");
      const title = form.elements.job_other.value;
      if (OUT_OF_SCOPE.test(title)) return focusWorkerError(0, "job_other", "eScope"), false;
      if (/\d{4,}/.test(title)) return focusWorkerError(0, "job_other", "eId"), false;
      if (title.length < 2 || title.length > 40) return focusWorkerError(0, "job_other", "eJobOther"), false;
    } else if (!titlesOf(form.elements.category.value).includes(form.elements.job_title.value)) {
      return focusWorkerError(0, "job_title", "eJobTitle"), false;
    }
    return true;
  }
  if (step === 1) {
    form.elements.poster_name.value = $("workerNameInput").value.trim();
    form.elements.description.value = bilingualEditor.original("note");
    const name = form.elements.poster_name.value;
    if (name.length < 2 || name.length > 60) return focusWorkerError(1, "poster_name", "eName"), false;
    const ageRaw = form.elements.age.value.trim();
    if (ageRaw && (!Number.isInteger(Number(ageRaw)) || Number(ageRaw) < 18 || Number(ageRaw) > 75)) return focusWorkerError(1, "age", "eAge"), false;
    const note = form.elements.description.value;
    if (note.length > 800) return focusWorkerError(1, "description", "eDetails"), false;
    if (FEE_PATTERN.test(note)) return focusWorkerError(1, "description", "eFees"), false;
    if (/\d{12}/.test(note)) return focusWorkerError(1, "description", "eId"), false;
    const salary = form.elements.salary_s.value;
    if (salary !== "" && (!Number.isInteger(Number(salary)) || Number(salary) < 0 || Number(salary) > 5000)) return focusWorkerError(1, "salary", "eSalary"), false;
    const residency = form.elements.residency_title.value.trim();
    if (residency && (residency.length < 2 || residency.length > 60 || /\d{4,}/.test(residency))) return focusWorkerError(1, "residency_title", /\d{4,}/.test(residency) ? "eId" : "eResidency"), false;
    if (form.elements.area.value && !AREAS.includes(form.elements.area.value)) return focusWorkerError(1, "area", "eArea"), false;
    return true;
  }
  if (!$("workerInKuwait").checked) return focusWorkerError(2, "in_kuwait", "eInKuwait"), false;
  form.elements.inKuwait.checked = true;
  return true;
}

// ---------- browse ----------
function renderSide() {
  const hiring = state.kind === "hiring";
  $("roleJob").setAttribute("aria-pressed", hiring);
  $("roleWorker").setAttribute("aria-pressed", !hiring);
  $("roleJob").innerHTML = '<span lang="en" dir="ltr">Jobs</span><span aria-hidden="true">·</span><span lang="ar" dir="rtl">وظائف</span>';
  $("roleWorker").innerHTML = '<span lang="en" dir="ltr">Workers</span><span aria-hidden="true">·</span><span lang="ar" dir="rtl">عمال</span>';
  $("roleJob").setAttribute("aria-label", t("roleJob"));
  $("roleWorker").setAttribute("aria-label", t("roleWorker"));
  $("browseHeading").innerHTML = bilingualHeadingContent(hiring ? "Jobs" : "Workers", hiring ? "وظائف" : "عمال");
  $("intro").textContent = t(hiring ? "introJob" : "introWorker");
  // Both posting routes stay available; the selected tab only changes their order.
  state.formKind = "hiring";
  updateAccountButton();
  fillSelect($("catFilter"), CAT_KEYS, catLabel, t("allTypes"));
  $("catFilter").value = state.cat;
  $("catFilter").setAttribute("aria-label", t("fCategory"));
  $("catFilter").classList.toggle("on", !!state.cat);
  const chipLabels = { all: { en: "All", ar: "الكل", ur: "سب", tl: "Lahat" },
    cafe: { en: "Cafe", ar: "مقهى", ur: "کیفے", tl: "Cafe" },
    kitchen: { en: "Kitchen", ar: "مطبخ", ur: "باورچی خانہ", tl: "Kusina" },
    cleaning: { en: "Cleaning", ar: "تنظيف", ur: "صفائی", tl: "Paglilinis" },
    salon: { en: "Salon", ar: "صالون", ur: "سیلون", tl: "Salon" },
    shops: { en: "Shops", ar: "متاجر", ur: "دکانیں", tl: "Tindahan" },
    service_crew: { en: "Service crew", ar: "طاقم خدمة", ur: "سروس ٹیم", tl: "Service crew" },
    other: { en: "Other", ar: "أخرى", ur: "دیگر", tl: "Iba pa" } };
  const chipItems = ["", "cafe", "kitchen", "cleaning", "salon", "shop_sales", "service_crew", "other"];
  $("categoryChips").setAttribute("aria-label", t("fCategory"));
  const chipCategory = key => key === "shop_sales" ? "shops" : key || "all";
  $("categoryChips").innerHTML = chipItems.map(key => {
    const group = chipCategory(key), label = chipLabels[group]?.[state.lang] || chipLabels[group]?.en || catLabel(key);
    return `<button type="button" class="category-chip" data-category="${esc(key)}" aria-pressed="${state.cat === key}">${key ? categoryIcon(group) : categoryIcon("all")}<span>${esc(label)}</span></button>`;
  }).join("");
}

function visible() {
  const q = state.q.trim().toLowerCase();
  return state.ads.filter(a => !a.is_sample && a.kind === state.kind && (!state.cat || a.category === state.cat) &&
    (!q || [a.title, a.job_title, a.title_en, a.title_ar, adJobLabel(a), a.residency_title, a.description, a.note_en, a.note_ar, a.poster_name, a.area, areaLabel(a.area), catLabel(a.category)].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

// Each listing has its own server-rendered page for social previews and search indexing.
const adUrl = id => /^[0-9a-f-]{36}$/i.test(String(id))
  ? `${location.origin}/a/${encodeURIComponent(id)}?lang=${encodeURIComponent(state.lang)}`
  : baseUrl() + "#ad-" + id;

function render() {
  if (!state.loaded) { $("count").textContent = t("loading"); $("list").innerHTML = `<li class="loading" aria-busy="true"></li>`; return; }
  const rows = visible();
  $("count").textContent = t("count", { n: rows.length });
  $("list").innerHTML = rows.length ? rows.map(a => {
    const open = state.open === a.id;
    const hiring = a.kind === "hiring";
    const job = adJobLabel(a);
    const msg = hiring ? t("waMsgHiring", { title: job }) : t("waMsgSeeking", { name: a.poster_name, cat: job });
    const share = t("shareMsg", { title: job, area: areaLabel(a.area), url: adUrl(a.id) });
    const phoneFact = a.whatsapp
      ? `<span class="num" dir="ltr">${esc(formatInternationalPhone(a.whatsapp))}</span>`
      : "";
    const contactAction = !hiring && !a.whatsapp
      ? `<button class="btn" type="button" data-contact-login="${esc(a.id)}">${esc(t("loginToContact"))}</button>`
      : hiring
          ? `<a class="btn wa" href="https://wa.me/${esc(a.whatsapp)}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">${esc(t("waHiring"))}</a>`
          : `<a class="btn wa" href="/contact/${encodeURIComponent(a.id)}?text=${encodeURIComponent(msg)}">${esc(t("waSeeking"))}</a>`;
    const categoryNames = { cafe: "Cafe", kitchen: "Kitchen", cleaning: "Cleaning", salon: "Salon", shop_sales: "Shops", service_crew: "Service crew", other: "Other" };
    const salaryMissing = ({ en: "Salary not specified", ar: "الراتب غير محدد", ur: "تنخواہ درج نہیں", tl: "Hindi tinukoy ang sahod" })[state.lang];
    const ticket = renderAdTicket(a, { language: state.lang, title: job, area: areaLabel(a.area), business: a.poster_name,
      posted: ago(a.created_at), categoryLabel: catLabel(a.category) || categoryNames[a.category] || a.category,
      salaryLabel: state.lang === "ar" ? "د.ك / شهرياً" : state.lang === "ur" ? "د.ک / ماہ" : state.lang === "tl" ? "KD / buwan" : "KD / month",
      salaryMissing });
    const detailFacts = [
      `<span class="detail-fact" dir="auto">${esc(a.poster_name)}</span>`,
      a.age ? `<span class="detail-fact">${esc(t("ageFact", { n: a.age }))}</span>` : "",
      `<span class="detail-fact">${esc(areaLabel(a.area))}</span>`,
      !hiring ? renderTransferBadge(a.can_transfer, state.lang) : "",
      a.residency_title ? `<span class="listing-chip residency-fact">${esc(t("residencyFact", { t: localizedAdResidency(a, state.lang) }))}</span>` : "",
      phoneFact
    ].filter(Boolean).join("");
    return `<li class="ad ${hiring ? "ad-hiring" : "ad-seeking"}" id="ad-${esc(a.id)}">
      <button class="head" data-id="${esc(a.id)}" aria-expanded="${open}">
        <span class="main">${ticket}</span>
        <span class="listing-chevron" aria-hidden="true">${open ? "−" : "+"}</span>
      </button>
      ${open ? `<div class="detail">
        <div class="ticket-perf" aria-hidden="true"></div>
        <div class="detail-content">
        <p class="detail-description" dir="auto">${esc(localizedAdNote(a, state.lang))}</p>
        <div class="facts detail-meta">${detailFacts}</div>
        <div class="acts">
          ${contactAction}
          <a class="btn" href="https://wa.me/?text=${encodeURIComponent(share)}" target="_blank" rel="noopener">${esc(t("share"))}</a>
          <button class="link" data-report="${esc(a.id)}"${state.reported.has(String(a.id)) ? " disabled" : ""}>${esc(t(state.reported.has(String(a.id)) ? "reported" : "report"))}</button>
        </div>
        </div>
      </div>` : ""}
    </li>`;
  }).join("") : state.kind === "hiring" && !state.ads.some(ad => !ad.is_sample && ad.kind === "hiring")
    ? `<li class="empty"><p>${esc(t("jobsEmpty"))}</p><button class="btn primary" type="button" data-empty-post-job>${esc(t("postHiring"))}</button></li>`
    : `<li class="empty">${esc(t("noMatch"))}</li>`;
}

let loadSequence = 0;
async function load() {
  const sequence = ++loadSequence;
  try {
    const ads = await api("/api/ads");
    if (sequence !== loadSequence) return;
    state.ads = ads;
    state.loaded = true;
    // A data refresh must never navigate back to a previously expanded ad.
    render();
  } catch {
    if (sequence !== loadSequence) return;
    state.loaded = true; state.ads = [];
    $("count").textContent = t("loadErr"); $("list").innerHTML = "";
    note(t("loadErr"));
  }
}

function writeBrowseRoute(push = false) {
  const url = new URL(location.href);
  url.searchParams.set("tab", state.kind === "hiring" ? "jobs" : "workers");
  for (const key of ["kind", "contact", "account"]) url.searchParams.delete(key);
  url.hash = state.open ? `ad-${state.open}` : "";
  const next = url.pathname + url.search + url.hash;
  if (next !== location.pathname + location.search + location.hash) {
    history[push ? "pushState" : "replaceState"](null, "", next);
  }
}

function browseKindFromLocation() {
  const params = new URLSearchParams(location.search);
  const tabs = { __proto__: null, jobs: "hiring", hiring: "hiring", workers: "seeking", seeking: "seeking" };
  return tabs[params.get("tab")] || tabs[params.get("kind")] || "seeking";
}

function openFromHash() {
  if (/^#remove-[0-9a-f-]{36}\.[0-9a-f-]{36}$/i.test(location.hash)) {
    history.replaceState(null, "", location.pathname + location.search);
  }
  state.kind = browseKindFromLocation();
  state.open = null;
  state.cat = state.q = "";
  $("q").value = "";
  const m = location.hash.match(/^#ad-(.+)$/);
  const contactId = new URLSearchParams(location.search).get("contact");
  const id = m?.[1] || contactId;
  const ad = id && state.ads.find(a => String(a.id) === id);
  if (ad) { state.kind = ad.kind; state.open = ad.id; }
  show("browse");
  renderSide(); render();
  if (ad) document.getElementById("ad-" + ad.id)?.scrollIntoView({ block: "center" });
  else if (id && state.loaded) note(t("adGone"));
}

// ---------- post ----------
function renderForm() {
  bilingualEditor.render();
  const h = state.formKind === "hiring";
  const jobSelect = $("form").elements.job_title;
  if (jobSelect.dataset.formKind !== state.formKind) {
    const selected = jobSelect.value;
    fillJobs($("form").elements.category.value);
    if ([...jobSelect.options].some(option => option.value === selected)) jobSelect.value = selected;
  }
  const business = h ? employerUi.business : null;
  const useBusiness = Boolean(business);
  $("fTitle").textContent = t(h ? "formHiringTitle" : "formSeekingTitle");
  $("lArea").textContent = t(h ? "fAreaH" : "fAreaS");
  document.querySelectorAll("#form .h-only").forEach(el => { el.hidden = !h; });
  document.querySelectorAll("#form .s-only").forEach(el => { el.hidden = h; });
  $("lDetails").textContent = t(h ? "fDetailsH" : "fDetailsS");
  $("hDetails").textContent = t(h ? "fDetailsHhint" : "fDetailsShint");
  $("lName").textContent = t(h ? "fNameH" : "fNameS");
  $("doneText").textContent = t(h ? "doneHiring" : "doneSeeking");
  $("submitBtn").textContent = t(state.editingAdId ? "saveChanges" : "publish");
  $("cancel").hidden = !h;
  $("areaField").hidden = false;
  $("posterField").hidden = useBusiness;
  $("form").elements.area.required = h && !useBusiness;
  $("form").elements.category.required = h;
  $("form").elements.poster_name.required = h && !useBusiness;
  $("form").elements.description.required = h;
  $("form").elements.age.required = false;
  $("form").elements.salary_s.required = false;
  $("form").elements.residency_title.required = false;
  $("workerInlineAuth").hidden = h || employerUi.authenticated || !state.workerAuthVisible;
  $("workerCodeStep").hidden = !state.workerOtpSent;
  $("workerSendCode").hidden = $("workerInlineAuth").hidden || state.workerOtpSent;
  $("workerVerifyPublish").hidden = $("workerInlineAuth").hidden || !state.workerOtpSent;
  $("submitBtn").hidden = !$("workerInlineAuth").hidden;
  $("form").elements.worker_phone.disabled = state.workerOtpSent;
  $("form").elements.worker_phone_country.disabled = state.workerOtpSent;
  $("workerTestHint").hidden = !(state.workerMethod === "email" ? employerUi.devFixedEmailOtp : employerUi.devFixedOtp);
  $("workerTestHint").textContent = employerUi.text("devFixedOtpHint");
  const accountSummary = $("accountPhoneSummary");
  accountSummary.hidden = h || !employerUi.authenticated;
  if (!accountSummary.hidden) {
    accountSummary.innerHTML = employerUi.phone
      ? `${esc(t("accountContact"))}<br><span dir="ltr">${esc(formatInternationalPhone(employerUi.phone))} · ${esc(LAUNCH_STRINGS[state.lang]?.verified || LAUNCH_STRINGS.en.verified)}</span>`
      : `${esc(employerUi.email)} · ${esc(LAUNCH_STRINGS[state.lang]?.verified || LAUNCH_STRINGS.en.verified)}<br>${esc(t("contactRequired"))}`;
  }
  const contactField = $("workerContactField");
  const needsSeparateContact = !h && employerUi.authenticated && !employerUi.phone;
  contactField.hidden = !needsSeparateContact;
  if (needsSeparateContact && !$("workerContactControl").dataset.initialized) {
    initializePhoneControl($("workerContactControl"));
    $("workerContactControl").dataset.initialized = "true";
  }
  if (!state.workerOtpSent && !state.workerAuthVisible) state.workerMethod = employerUi.defaultMethod || "email";
  if (!employerUi.whatsappLoginEnabled) state.workerMethod = "email";
  $("workerLoginMethod").value = state.workerMethod;
  $("workerLoginEmailLabel").hidden = state.workerMethod !== "email" || state.workerOtpSent;
  $("workerLoginPhoneControl").closest("label").hidden = state.workerMethod === "email" || state.workerOtpSent;
  $("workerLoginMethod").closest("label").hidden = state.workerOtpSent || !employerUi.whatsappLoginEnabled;
  $("workerSwitchMethod").hidden = state.workerOtpSent || !employerUi.whatsappLoginEnabled;
  $("workerSwitchMethod").textContent = LAUNCH_STRINGS[state.lang]?.[state.workerMethod === "email" ? "usePhone" : "useEmail"] || LAUNCH_STRINGS.en[state.workerMethod === "email" ? "usePhone" : "useEmail"];
  $("workerLoginMethod").querySelector('[value="email"]').textContent = t("methodEmail");
  $("workerLoginMethod").querySelector('[value="phone"]').textContent = t("methodPhone");
  $("workerAuthIntro").textContent = t(state.workerMethod === "email" ? "signInIntroEmail" : "signInIntroPhone");
  $("workerCodeIntro").textContent = t(state.workerMethod === "email" ? "codeSentEmail" : "codeSentPhone");
  $("workerChangeNumber").textContent = t(state.workerMethod === "email" ? "changeEmail" : "changeNumber");
  $("workerSendCode").textContent = t(state.workerMethod === "email" ? "getCodeEmail" : "sendCode");
  const methodAvailable = state.workerMethod === "email" ? employerUi.emailLoginAvailable : employerUi.phoneLoginAvailable;
  $("workerMethodAvailability").hidden = methodAvailable;
  $("workerMethodAvailability").textContent = t(state.workerMethod === "email" ? "emailUnavailable" : "phoneUnavailable");
  $("workerLoginMethod").querySelector('[value="email"]').disabled = employerUi.emailLoginAvailable === false;
  $("workerLoginMethod").querySelector('[value="phone"]').disabled = employerUi.phoneLoginAvailable === false;
  const summary = $("hiringBusinessSummary");
  summary.hidden = !useBusiness;
  renderWorkerFlow();
  hiringForm.render(h);
  updateBilingualHeadings();
  if (h && hiringIssues.length) {
    clearValidationErrors($("form"));
    hiringForm.showIssues(hiringIssues, { focus: false });
  }
}

function beginNewHiring() {
  if (!employerUi.authenticated || !employerUi.business) return openEmployer("worker");
  state.formKind = "hiring";
  state.editingAdId = null;
  state.workerAuthVisible = false;
  state.workerOtpSent = false;
  state.workerStep = 0;
  hiringIssues = [];
  const form = $("form");
  form.reset();
  form.elements.category.value = "";
  fillJobs("");
  form.elements.area.value = employerUi.business.area;
  show("post");
}

function show(view) {
  $("browse").hidden = view !== "browse"; $("post").hidden = view !== "post"; $("myAds").hidden = view !== "myAds"; $("myBusiness").hidden = view !== "business"; $("hero").hidden = view !== "browse";
  if (view === "business") $("myBusiness").setAttribute("aria-label", employerUi.text("dashboardTitle"));
  if (view === "post") { renderForm(); $("form").hidden = false; $("done").hidden = true; $("err").textContent = ""; clearValidationErrors($("form")); }
  note("");
  window.scrollTo(0, 0);
}

function adValidationProblem(ad, form, hiring) {
  const bilingual = bilingualIssue(ad, { custom: ad.job_title_custom, feePattern: FEE_PATTERN, scopePattern: OUT_OF_SCOPE });
  if (bilingual) return { field: bilingual.field, key: bilingual.error };
  if (!ad.category) return { field: "category", key: "eCategory" };
  if (hasCustomJobTitle(ad)) {
    if (OUT_OF_SCOPE.test(ad.job_title)) return { field: "job_other", key: "eScope" };
    if (/\d{4,}/.test(ad.job_title)) return { field: "job_other", key: "eId" };
    if (ad.job_title.length < 2 || ad.job_title.length > 40) return { field: "job_other", key: "eJobOther" };
  } else if (!titlesOf(ad.category).includes(ad.job_title)) {
    return { field: "job_title", key: "eJobTitle" };
  }

  const rawSalary = form.elements.namedItem(hiring ? "salary_h" : "salary_s").value;
  if (rawSalary !== "" && (!Number.isInteger(Number(rawSalary)) || Number(rawSalary) < 0 || Number(rawSalary) > 5000)) {
    return { field: "salary", key: "eSalary" };
  }

  if (!hiring && ad.can_transfer && !TRANSFER.includes(ad.can_transfer)) return { field: "can_transfer", key: "eTransfer" };
  if (!hiring && ad.residency_title &&
      (ad.residency_title.length < 2 || ad.residency_title.length > 60 || /\d{4,}/.test(ad.residency_title))) {
    return { field: "residency_title", key: /\d{4,}/.test(ad.residency_title) ? "eId" : "eResidency" };
  }
  if (!hiring && ad.age !== null && !(ad.age >= 18 && ad.age <= 75)) return { field: "age", key: "eAge" };
  if ((hiring && ad.description.length < 10) || ad.description.length > 800) return { field: "description", key: "eDetails" };
  if (!hiring && ad.poster_name.length < 2) return { field: "poster_name", key: "eName" };
  if (hiring && !form.elements.isBusiness.checked) return { field: "is_business", key: "eBusinessCheck" };
  if (hiring && !form.elements.noFees.checked) return { field: "no_fees", key: "eNoFeesCheck" };
  if (!hiring && !form.elements.inKuwait.checked) return { field: "in_kuwait", key: "eInKuwait" };

  if (FEE_PATTERN.test(`${ad.job_title} ${ad.description}`)) {
    return { field: FEE_PATTERN.test(ad.job_title) ? "job_title" : "description", key: "eFees" };
  }
  if (/\d{12}/.test(ad.description)) return { field: "description", key: "eId" };
  return null;
}

function collectAd(form = $("form")) {
  const f = new FormData(form), hiring = state.formKind === "hiring";
  const salary = f.get(hiring ? "salary_h" : "salary_s");
  const ageValue = String(f.get("age") || "").trim();
  const ad = {
    kind: state.formKind,
    lang: state.lang,
    category: f.get("category"),
    ...bilingualEditor.collect(customJobSelected(form)),
    job_title: customJobSelected(form) ? bilingualEditor.original("title") : f.get("job_title"),
    job_title_custom: customJobSelected(form),
    area: f.get("area") || (hiring ? employerUi.business?.area || "" : ""),
    salary: salary ? Number(salary) : null,
    benefits: hiring ? BENEFITS.filter(benefit => f.get(`b_${benefit}`)) : [],
    can_transfer: hiring ? null : (f.get("can_transfer") || "unknown"),
    residency_title: hiring ? null : ((f.get("residency_title") || "").trim() || null),
    description: bilingualEditor.original("note"),
    poster_name: hiring && employerUi.business ? employerUi.business.name : (f.get("poster_name") || "").trim(),
    whatsapp: hiring && employerUi.business ? employerUi.business.whatsapp : employerUi.phone || composeInternationalPhone(f.get("contact_country"), f.get("contact_number")),
    age: hiring || !ageValue ? null : parseInt(ageValue, 10),
    is_business: hiring ? true : !!f.get("isBusiness"),
    no_fees: !!f.get("noFees"),
    in_kuwait: !!f.get("inKuwait")
  };
  if (hiring) ad.validation_mode = "all";
  if (!hiring) {
    ad.experience_band = state.workerExperience;
    ad.languages_spoken = [...state.workerLanguages];
    ad.whatsapp_opt_in = $("workerWhatsAppOptIn").checked;
  }
  return ad;
}

async function displayAdError(error) {
  if (state.formKind === "hiring" && error.details?.errors?.length) {
    hiringIssues = error.details.errors;
    clearValidationErrors($("form"));
    hiringForm.showIssues(hiringIssues);
    return;
  }
  if (error.message === "posting_blocked") {
    $("err").textContent = t("postingBlocked");
    return;
  }
  if (error.message === "login_required" && state.formKind === "seeking") {
    await employerUi.refresh().catch(() => {});
    state.workerAuthVisible = true;
    state.workerMethod = employerUi.defaultMethod || "email";
    state.workerOtpSent = false;
    renderForm();
    (state.workerMethod === "email" ? $("workerLoginEmail") : $("workerLoginPhone")).focus();
    return;
  }
  if (error.message === "login_required" || error.message === "business_profile_required") {
    return openEmployer("worker");
  }
  const messages = {
    rate_limit: "eLimit", duplicate: "eDuplicate", fee_mention: "eFees", id_number: "eId",
    out_of_scope: "eScope", eCategory: "eCategory", eJobTitle: "eJobTitle", eJobOther: "eJobOther",
    eArea: "eArea", eSalary: "eSalary", eDetails: "eDetails", eName: "eName",
    eAge: "eAge", eTransfer: "eTransfer", eResidency: "eResidency",
    eBenefits: "eBenefits", eId: "eId", eFees: "eFees", eBusinessCheck: "eBusinessCheck",
    eExperience: "eExperience", eLanguages: "eLanguages", eScope: "eScope", ePhone: "ePhone",
    eNoFeesCheck: "eNoFeesCheck", eInKuwait: "eInKuwait"
  };
  const field = error.details?.field || null;
  if (showBilingualError(field, t(error.message))) return;
  if (state.formKind === "seeking" && (field || messages[error.message])) {
    const fieldMap = {
      category: [0, "eCategory"], job_title: [0, "eJobTitle"], job_other: [0, "eJobOther"],
      poster_name: [1, "eName"], description: [1, "eDetails"],
      age: [1, "eAge"], experience_band: [1, "eExperience"], languages_spoken: [1, "eLanguages"],
      area: [1, "eArea"], salary: [1, "eSalary"], can_transfer: [1, "eTransfer"], residency_title: [1, "eResidency"],
      in_kuwait: [2, "eInKuwait"], whatsapp: [2, "ePhone"], contact_number: [2, "ePhone"]
    };
    const [step, key] = fieldMap[field] || [state.workerStep, "eGeneric"];
    focusWorkerError(step, field, messages[error.message] || key);
    return;
  }
  showFormError($("form"), field, messages[error.message] || "eGeneric");
}

async function publishAd(ad) {
  const btn = $("submitBtn");
  const workerBtn = $("workerStepNext");
  btn.disabled = true;
  workerBtn.disabled = true;
  workerBtn.setAttribute("aria-busy", "true");
  try {
    const result = state.editingAdId
      ? await api(`/api/ads/${encodeURIComponent(state.editingAdId)}`, "PUT", ad)
      : await api("/api/ads", "POST", ad);
    triggerDomeSuccess();
    state.lastAd = { id: result.id || state.editingAdId, kind: ad.kind, title: adJobLabel(ad), updated: Boolean(state.editingAdId) };
    state.editingAdId = null;
    state.workerAuthVisible = false;
    state.workerOtpSent = false;
    state.workerOtpPhone = "";
    $("form").reset();
    fillJobs("");
    $("form").hidden = true;
    await showDone();
  } catch (error) {
    await displayAdError(error);
  } finally {
    btn.disabled = false;
    workerBtn.disabled = false;
    workerBtn.removeAttribute("aria-busy");
  }
}

async function submit(e) {
  e.preventDefault();
  const form = e.target;
  clearValidationErrors(form);
  $("err").textContent = "";
  $("workerStepError").textContent = "";
  if (state.formKind === "seeking" && state.workerStep < 2) {
    if (validateWorkerStep(state.workerStep)) {
      state.workerStep++;
      renderWorkerFlow();
    }
    return;
  }
  const ad = collectAd(form);
  if (state.formKind === "hiring") {
    hiringIssues = hiringProblems(ad, form);
    if (hiringIssues.length) {
      hiringForm.showIssues(hiringIssues);
      return;
    }
  }
  const problem = state.formKind === "hiring" ? null : adValidationProblem(ad, form, false);
  if (problem) {
    if (showBilingualError(problem.field, t(problem.key))) return;
    if (state.formKind === "seeking") {
      const step = ["category", "job_title", "job_other"].includes(problem.field) ? 0
        : ["poster_name", "age", "residency_title", "can_transfer", "description", "area", "salary", "experience_band", "languages_spoken"].includes(problem.field) ? 1 : 2;
      return focusWorkerError(step, problem.field, problem.key);
    }
    return showFormError(form, problem.field, problem.key, problem.vars);
  }
  if (state.formKind === "hiring" && (!employerUi.authenticated || !employerUi.business)) {
    return openEmployer("worker");
  }
  if (state.formKind === "seeking" && !employerUi.authenticated) {
    state.workerAuthVisible = true;
    state.workerMethod = employerUi.defaultMethod || "email";
    renderForm();
    (state.workerMethod === "email" ? $("workerLoginEmail") : $("workerLoginPhone")).focus({ preventScroll: true });
    $("workerInlineAuth").scrollIntoView({ block: "center", behavior: "smooth" });
    return;
  }
  if (state.formKind === "seeking" && !isValidInternationalPhone(ad.whatsapp)) {
    const split = splitInternationalPhone(ad.whatsapp);
    if (state.formKind === "seeking") return focusWorkerError(2, "contact_number", "ePhone");
    return showFormError(form, "contact_number", "ePhone", {digits:split?.country?.length || 8,code:split?.dialCode || "965"});
  }
  return publishAd(ad);
}

async function requestWorkerCode() {
  const form = $("form");
  const method = employerUi.whatsappLoginEnabled ? $("workerLoginMethod").value : "email";
  state.workerMethod = method;
  const countryCode = form.elements.worker_phone_country.value;
  const country = countryByDialCode(countryCode);
  const phone = method === "phone" ? composeInternationalPhone(countryCode, form.elements.worker_phone.value) : "";
  const email = $("workerLoginEmail").value.trim();
  const error = $("workerAuthError");
  error.textContent = "";
  clearInlineErrors($("workerInlineAuth"));
  form.elements.worker_phone.removeAttribute("aria-invalid");
  if (method === "phone" && !isValidInternationalPhone(phone)) {
    showInlineError(form.elements.worker_phone, employerUi.text("phoneInvalid", { digits: country.length, code: country.dialCode }));
    form.elements.worker_phone.focus();
    return;
  }
  if (method === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    showInlineError($("workerLoginEmail"), t("emailInvalid")); $("workerLoginEmail").focus(); return;
  }
  if ((method === "phone" && !employerUi.phoneLoginAvailable) || (method === "email" && !employerUi.emailLoginAvailable)) {
    return;
  }
  $("workerSendCode").disabled = true;
  try {
    await api("/api/account/otp/request", "POST", method === "email"
      ? { method, email, lang: state.lang }
      : { method, phone, lang: state.lang });
    state.workerOtpPhone = phone; state.workerOtpEmail = email;
    state.workerOtpSent = true;
    form.elements.worker_phone.disabled = true;
    form.elements.worker_phone_country.disabled = true;
    renderForm();
    $("workerLoginCode").focus();
  } catch (failure) {
    if (failure.message === "login_coming_soon" || failure.message === "email_unavailable") error.textContent = t(method === "email" ? "emailUnavailable" : "phoneUnavailable");
    else if (failure.message === "email_invalid") error.textContent = t("emailInvalid");
    else if (failure.message === "phone_invalid") error.textContent = employerUi.text("phoneInvalid", { digits: country.length, code: country.dialCode });
    else if (failure.message === "rate_limited") error.textContent = employerUi.text("rateLimited", { wait: `${failure.details?.retryAfterSeconds || 1} ${employerUi.text("seconds")}` });
    else if (failure.message === "otp_delivery_failed") error.textContent = employerUi.text("deliveryFailed");
    else error.textContent = employerUi.text("genericError");
    if (failure.details?.field === "phone") {
      showInlineError(form.elements.worker_phone, error.textContent);
      error.textContent = "";
      form.elements.worker_phone.focus();
    }
    if (failure.details?.field === "email") {
      showInlineError($("workerLoginEmail"), error.textContent);
      error.textContent = "";
      $("workerLoginEmail").focus();
    }
  } finally {
    $("workerSendCode").disabled = false;
  }
}

async function verifyWorkerCode() {
  const error = $("workerAuthError");
  error.textContent = "";
  clearInlineErrors($("workerInlineAuth"));
  $("workerLoginCode").removeAttribute("aria-invalid");
  const code = $("workerLoginCode").value.trim();
  if (!/^\d{6}$/.test(code)) {
    showInlineError($("workerLoginCode"), employerUi.text("codeRequired"));
    $("workerLoginCode").focus();
    return;
  }
  $("workerVerifyPublish").disabled = true;
  try {
    await api("/api/account/otp/verify", "POST", state.workerMethod === "email"
      ? { method: "email", email: state.workerOtpEmail, code, lang: state.lang }
      : { method: "phone", phone: state.workerOtpPhone, code, lang: state.lang });
    triggerDomeSuccess();
    await employerUi.refresh();
    state.workerAuthVisible = false;
    state.workerOtpSent = false;
    $("workerAuthError").textContent = "";
    renderForm();
    $("form").requestSubmit();
  } catch (failure) {
    if (failure.message === "otp_invalid") error.textContent = t("codeInvalid") + (Number.isFinite(failure.details?.attemptsRemaining) ? ` ${employerUi.text("attemptsLeft", { n: failure.details.attemptsRemaining })}` : "");
    else if (failure.message === "otp_expired") error.textContent = employerUi.text("codeExpired");
    else error.textContent = employerUi.text("genericError");
    showInlineError($("workerLoginCode"), error.textContent);
    error.textContent = "";
    $("workerLoginCode").focus();
  } finally {
    $("workerVerifyPublish").disabled = false;
  }
}

async function showDone() {
  await load();
  $("done").hidden = false;
  renderDone();
  window.scrollTo(0, 0);
}

function renderDone() {
  const ad = state.lastAd;
  const title = $("doneTitle");
  title.classList.toggle("worker-live-title", ad?.kind === "seeking" && !ad.updated);
  if (ad?.kind === "seeking" && !ad.updated) {
    title.innerHTML = '<span lang="en" dir="ltr">You’re live!</span><span lang="ar" dir="rtl">أنت الآن ظاهر!</span>';
    $("workerLiveReminder").hidden = false;
    $("workerLiveReminder").innerHTML = `<span lang="en" dir="ltr">This is free. Never pay anyone to get a job.</span><br><span lang="ar" dir="rtl">النشر مجاني. لا تدفع لأي شخص للحصول على وظيفة.</span>`;
    if (ad.id) {
      const publicUrl = `${location.origin}/a/${encodeURIComponent(ad.id)}?lang=${encodeURIComponent(state.lang)}`;
      $("workerLiveShare").href = `https://wa.me/?text=${encodeURIComponent(publicUrl)}`;
      $("workerLiveShare").textContent = wt("shareWhatsApp");
      $("workerLiveShare").hidden = false;
    } else $("workerLiveShare").hidden = true;
  } else {
    title.textContent = ad?.updated ? t("adUpdated") : t("doneTitle");
    $("workerLiveReminder").hidden = true;
    $("workerLiveShare").hidden = true;
  }
  $("doneText").textContent = t(ad?.kind === "hiring" ? "doneHiring" : "doneSeeking");
  $("manageAds").textContent = ad?.kind === "hiring" ? employerUi.text("myBusiness") : t("manageAds");
}

function updateAccountButton() {
  const button = $("accountBtn");
  if (!button) return;
  button.textContent = t(employerUi?.authenticated ? "myAccount" : "signIn");
  $("postBtn").querySelector("[data-posting-copy]").textContent = t("postingHiring");
  $("workerInviteBtn").querySelector("[data-posting-copy]").textContent = t("postingWorker");
  const options = $("postingOptions");
  const leadingAction = $(state.kind === "hiring" ? "workerInviteBtn" : "postBtn");
  if (options.firstElementChild !== leadingAction) options.prepend(leadingAction);
}

function renderMyAds() {
  const rows = state.myAds;
  const linkPhoneButton = $("workerLinkPhone");
  $("workerPhoneButtonHome").append(linkPhoneButton);
  $("myAdsDetails").innerHTML = renderPersonalAccountDetails({
    lang: state.lang,
    phone: employerUi.phone,
    email: employerUi.email,
    phoneFormat: formatInternationalPhone, whatsappLoginEnabled: employerUi.whatsappLoginEnabled
  });
  const verifyNotice = $("workerPhoneVerificationNotice");
  verifyNotice.hidden = !employerUi.whatsappLoginEnabled || Boolean(employerUi.phone);
  $("workerPhoneVerifySlot").append(linkPhoneButton);
  linkPhoneButton.hidden = !employerUi.whatsappLoginEnabled || !employerUi.authenticated || Boolean(employerUi.phone);
  linkPhoneButton.textContent = accountText(state.lang, "verifyCompact");
  $("myAdsList").innerHTML = renderWorkerAds({
    ads: rows, lang: state.lang, labels: employerUi.text,
    areaLabel, jobLabel
  });
  const accountHeading = !employerUi.business && rows.length
    ? accountText(state.lang, "myWorkerAds")
    : employerUi.business?.name || accountText(state.lang, "account");
  $("myAdsHero").innerHTML = `<section class="business-hero account-hero worker-account-hero" aria-label="${esc(accountText(state.lang,"account"))}">
    <div class="business-avatar" aria-hidden="true">${employerUi.business ? esc(String(employerUi.business.name || "").trim().slice(0,1).toLocaleUpperCase()) : `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M6 31V20a14 14 0 0 1 28 0v11M4 31h32" fill="none" stroke="currentColor" stroke-width="2"/></svg>`}</div>
    <div class="business-hero-copy"><p class="account-eyebrow">${esc(accountText(state.lang,"account"))}</p><h1 tabindex="-1" dir="auto">${esc(accountHeading)}</h1>
      ${!employerUi.business ? `<p class="account-profile-gate">${esc(accountText(state.lang,"noProfile"))}</p>` : ""}
    </div><button type="button" class="post-opening-button" id="postFromMyAds">${esc(accountText(state.lang, "postOpening"))}</button>
  </section>`;
  $("myAdsCount").textContent = accountText(state.lang, "jobCount", { n: rows.length });
  $("myAdsTitle").textContent = rows.length ? accountText(state.lang, "myWorkerAds") : accountText(state.lang, "myAds");
  $("workerLogout").textContent = accountText(state.lang, "logout");
  $("myAdsDangerTitle").textContent = accountText(state.lang, "danger");
  updateBilingualHeadings();
}

async function openMyAds() {
  if (!employerUi.authenticated) return openEmployer("account");
  show("myAds");
  $("myAdsError").textContent = "";
  try {
    const data = await api("/api/account/ads");
    state.myAds = Array.isArray(data.ads) ? data.ads : [];
    renderMyAds();
  } catch {
    $("myAdsError").innerHTML = `${esc(t("eGeneric"))} <button type="button" class="text-button" data-account-retry>${esc(accountText(state.lang,"retry"))}</button>`;
    $("myAdsList").innerHTML = "";
  }
}

async function beginEditingAd(ad) {
  if (!ad?.id) return;
  hiringIssues = [];
  state.editingAdId = ad.id;
  state.formKind = ad.kind;
  state.workerAuthVisible = false;
  state.workerOtpSent = false;
  state.workerStep = 0;
  state.workerExperience = EXPERIENCE_BANDS.includes(ad.experience_band) ? ad.experience_band : null;
  state.workerLanguages = Array.isArray(ad.languages_spoken)
    ? ad.languages_spoken.filter(code => SPOKEN_LANGUAGES.some(language => language.code === code)) : [];
  const form = $("form");
  form.reset();
  show("post");
  form.elements.category.value = ad.category;
  fillJobs(ad.category);
  if (hasCustomJobTitle(ad)) {
    if (ad.category !== "other") form.elements.job_title.value = CUSTOM_JOB_TITLE;
    form.elements.job_other.value = ad.job_title || "";
  } else form.elements.job_title.value = ad.job_title || "";
  form.elements.area.value = ad.area || "";
  form.elements.description.value = ad.description || "";
  form.elements.poster_name.value = ad.poster_name || "";
  form.elements.age.value = ad.age || "";
  form.elements.residency_title.value = ad.residency_title || "";
  form.elements.inKuwait.checked = ad.kind === "seeking";
  form.elements.isBusiness.checked = ad.kind === "hiring";
  form.elements.noFees.checked = ad.kind === "hiring";
  form.elements[ad.kind === "hiring" ? "salary_h" : "salary_s"].value = ad.salary ?? "";
  for (const benefit of BENEFITS) form.elements[`b_${benefit}`].checked = (ad.benefits || []).includes(benefit);
  for (const option of form.elements.can_transfer) option.checked = option.value === ad.can_transfer;
  $("workerNameInput").value = ad.poster_name || "";
  $("workerNoteInput").value = ad.description || "";
  $("workerInKuwait").checked = ad.kind === "seeking";
  $("workerWhatsAppOptIn").checked = ad.whatsapp_opt_in === true;
  bilingualEditor.load(ad);
  renderForm();
  if (ad.kind === "seeking" && !employerUi.phone && ad.whatsapp) {
    const contact = splitInternationalPhone(ad.whatsapp);
    if (contact) {
      form.elements.contact_country.value = contact.dialCode;
      form.elements.contact_number.value = contact.nationalNumber;
    }
  }
}

async function enterWorkerView(intent = "worker") {
  show("browse");
  const contactId = intent === "contact" ? state.pendingContactId : null;
  state.pendingContactId = null;
  state.kind = "seeking";
  state.cat = "";
  state.q = "";
  state.open = contactId;
  writeBrowseRoute();
  $("q").value = "";
  renderSide();
  render();
  await load();
  if (contactId && !state.ads.some(ad => String(ad.id) === String(contactId))) {
    state.open = null;
    state.pendingContactId = null;
    render();
  }
}

async function browseWorkerListings() {
  state.kind = "seeking";
  state.cat = "";
  state.q = "";
  state.open = null;
  state.pendingContactId = null;
  writeBrowseRoute(true);
  $("q").value = "";
  renderSide();
  render();
  await load();
}

async function enterFindJob() {
  show("browse");
  state.kind = "hiring";
  state.cat = "";
  state.q = "";
  state.open = null;
  state.pendingContactId = null;
  writeBrowseRoute();
  $("q").value = "";
  renderSide();
  render();
  await load();
}

async function openEmployer(intent = "worker") {
  await employerUi.open(intent);
}

async function report(id) {
  if (state.reported.has(String(id))) return;
  try {
    await api(`/api/ads/${id}/report`, "POST", {});
    state.reported.add(String(id)); render();
  } catch { note(t("eGeneric")); }
}

// ---------- events ----------
$("lang").innerHTML = LANGS.map(l => `<option value="${l.code}">${esc(l.name)}</option>`).join("");
$("lang").addEventListener("change", e => { state.lang = e.target.value; store.set("sk-lang", state.lang); applyLang(); });
document.querySelector(".roles").addEventListener("click", e => {
  const b = e.target.closest("[data-kind]"); if (!b) return;
  note("");
  if (b.dataset.kind === "seeking") {
    return browseWorkerListings();
  }
  state.kind = "hiring"; state.open = null; state.pendingContactId = null;
  writeBrowseRoute(true); renderSide(); render();
});
$("categoryChips").addEventListener("click", e => {
  const button = e.target.closest("[data-category]");
  if (!button) return;
  $("catFilter").value = button.dataset.category;
  $("catFilter").dispatchEvent(new Event("change", { bubbles: true }));
});
$("workerInviteBtn").addEventListener("click", () => {
  state.formKind = "seeking";
  state.editingAdId = null;
  state.workerStep = 0;
  state.workerExperience = null;
  state.workerLanguages = [];
  state.workerAuthVisible = false;
  state.workerOtpSent = false;
  $("form").reset();
  show("post");
});
$("workerStepBack").addEventListener("click", () => {
  if (state.workerStep > 0) {
    if (state.workerStep === 2) state.workerAuthVisible = false;
    state.workerStep--;
    $("workerStepError").textContent = "";
    renderForm();
  }
});
$("workerStepNext").addEventListener("click", () => {
  if (state.workerStep < 2) {
    if (!validateWorkerStep(state.workerStep)) return;
    state.workerStep++;
    if (state.workerStep === 2 && !employerUi.authenticated) state.workerAuthVisible = true;
    renderForm();
  } else $("form").requestSubmit();
});
$("workerCategories").addEventListener("click", event => {
  const button = event.target.closest("[data-worker-category]");
  if (!button) return;
  const form = $("form"), category = button.dataset.workerCategory;
  form.elements.category.value = category;
  fillJobs(category);
  if (category !== "other") form.elements.job_title.value = "";
  else form.elements.job_other.value = $("workerOtherInput").value || "";
  $("workerStepError").textContent = "";
  renderWorkerFlow();
});
$("workerJobs").addEventListener("click", event => {
  const button = event.target.closest("[data-worker-job]");
  if (!button) return;
  $("form").elements.job_title.value = button.dataset.workerJob;
  $("workerStepError").textContent = "";
  renderWorkerFlow();
  if (button.dataset.workerJob === CUSTOM_JOB_TITLE) $("workerOtherInput").focus();
});
$("workerOtherInput").addEventListener("input", event => {
  $("form").elements.job_other.value = event.target.value;
  updateWorkerPreview();
});
$("workerExperienceChoices").addEventListener("click", event => {
  const button = event.target.closest("[data-experience]");
  if (!button) return;
  state.workerExperience = state.workerExperience === button.dataset.experience ? null : button.dataset.experience;
  renderWorkerFlow();
});
$("workerLanguageChoices").addEventListener("click", event => {
  const button = event.target.closest("[data-language]");
  if (!button) return;
  const code = button.dataset.language;
  state.workerLanguages = state.workerLanguages.includes(code)
    ? state.workerLanguages.filter(value => value !== code) : [...state.workerLanguages, code];
  renderWorkerFlow();
});
$("workerNameInput").addEventListener("input", event => {
  $("form").elements.poster_name.value = event.target.value;
  updateWorkerPreview();
});
$("workerNoteInput").addEventListener("input", event => {
  $("form").elements.description.value = event.target.value;
});
$("workerInKuwait").addEventListener("change", event => { $("form").elements.inKuwait.checked = event.target.checked; });
$("workerExtraFields").addEventListener("input", updateWorkerPreview);
$("workerExtraFields").addEventListener("change", updateWorkerPreview);
$("catFilter").addEventListener("change", e => { state.cat = e.target.value; state.open = null; renderSide(); render(); });
$("q").addEventListener("input", e => { state.q = e.target.value; render(); });
$("clear").addEventListener("click", () => { state.cat = state.q = ""; $("q").value = ""; renderSide(); render(); });
$("list").addEventListener("click", e => {
  if (e.target.closest("[data-empty-post-job]")) { $("postBtn").click(); return; }
  const loginToContact = e.target.closest("[data-contact-login]");
  if (loginToContact) {
    state.pendingContactId = loginToContact.dataset.contactLogin;
    state.open = state.pendingContactId;
    render();
    return openEmployer("contact");
  }
  const contact = e.target.closest("a.btn.wa");
  if (contact) {
    const row = contact.closest(".ad");
    const id = row?.id.replace(/^ad-/, "");
    const ad = state.ads.find(item => String(item.id) === id);
    if (ad?.kind === "hiring") {
      const message = t("waMsgHiring", { title: adJobLabel(ad) });
      contact.href = `/contact/${encodeURIComponent(ad.id)}?text=${encodeURIComponent(message)}`;
      return;
    }
  }
  const r = e.target.closest("[data-report]"); if (r) return report(r.dataset.report);
  const h = e.target.closest("[data-id]"); if (!h) return;
  const id = h.dataset.id;
  const snapshots = [...new Set([state.open, id].filter(Boolean))].map(key => {
    const card = document.getElementById("ad-" + key);
    return card ? { key, height: card.getBoundingClientRect().height, detail: card.querySelector(".detail")?.cloneNode(true) } : null;
  }).filter(Boolean);
  state.open = String(state.open) === id ? null : state.ads.find(a => String(a.id) === id)?.id ?? null;
  writeBrowseRoute();
  render();
  document.getElementById("ad-" + id)?.querySelector(".head")?.focus({ preventScroll: true });
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const snapshot of snapshots) {
    const card = document.getElementById("ad-" + snapshot.key);
    if (!card?.animate) continue;
    const height = card.getBoundingClientRect().height;
    if (Math.abs(height - snapshot.height) < 1) continue;
    let ghost;
    if (snapshot.detail && !card.querySelector(".detail")) {
      ghost = snapshot.detail;
      ghost.className = "ticket-collapse-ghost";
      ghost.inert = true;
      ghost.setAttribute("aria-hidden", "true");
      ghost.style.pointerEvents = "none";
      ghost.querySelectorAll("a,button,input,select,textarea,[tabindex]").forEach(node => node.tabIndex = -1);
      card.append(ghost);
    }
    const content = ghost || card.querySelector(".detail");
    content?.animate(ghost ? [{opacity:1},{opacity:0}] : [{opacity:0},{opacity:1}], {duration:180});
    const animation = card.animate([{height:snapshot.height+"px"},{height:height+"px"}],
      {duration:200,easing:"ease-in-out",fill:"forwards"});
    animation.finished.catch(() => {}).finally(() => { ghost?.remove(); animation.cancel(); });
  }
});
$("postBtn").addEventListener("click", beginNewHiring);
$("accountBtn").addEventListener("click", () => {
  if (!employerUi.authenticated) return openEmployer("account");
  if (employerUi.business) {
    if (!$("myBusiness").hidden) {
      $("myBusiness h1")?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
      return;
    }
    return openEmployer("manage");
  }
  return openMyAds();
});
$("closeEmployerDialog").addEventListener("click", () => employerUi.close());
$("cancel").addEventListener("click", () => show("browse"));
$("back").addEventListener("click", () => { show("browse"); renderSide(); render(); });
$("viewAd").addEventListener("click", () => {
  const a = state.lastAd; show("browse"); if (!a) return;
  state.kind = a.kind; state.cat = ""; state.q = ""; $("q").value = ""; state.open = a.id;
  writeBrowseRoute(true);
  renderSide(); render(); document.getElementById("ad-" + a.id)?.scrollIntoView({ block: "center" });
});
$("manageAds").addEventListener("click", () => {
  if (state.lastAd?.kind === "hiring") return openEmployer("manage");
  return openMyAds();
});
$("home").addEventListener("click", e => { e.preventDefault(); history.replaceState(null, "", location.pathname + location.search); enterWorkerView(); });
$("form").addEventListener("submit", submit);
$("form").elements.category.addEventListener("change", e => {
  fillJobs(e.target.value);
  if (state.formKind === "hiring") renderForm();
});
$("form").elements.job_title.addEventListener("change", () => {
  if (state.formKind === "hiring") renderForm();
});
$("form").addEventListener("input", () => {
  if (state.formKind !== "hiring" || !hiringIssues.length) return;
  hiringIssues = hiringProblems(collectAd(), $("form"));
  clearValidationErrors($("form"));
  hiringForm.showIssues(hiringIssues, { focus: false });
});
$("form").addEventListener("reset", () => { hiringIssues = []; });
$("workerSendCode").addEventListener("click", requestWorkerCode);
$("workerVerifyPublish").addEventListener("click", verifyWorkerCode);
$("workerChangeNumber").addEventListener("click", () => {
  state.workerOtpSent = false;
  $("form").elements.worker_phone.disabled = false;
  $("form").elements.worker_phone_country.disabled = false;
  $("workerLoginCode").value = "";
  $("workerCodeStep").hidden = true;
  $("workerAuthError").textContent = "";
  clearInlineErrors($("workerInlineAuth"));
  renderForm();
  (state.workerMethod === "email" ? $("workerLoginEmail") : $("workerLoginPhone")).focus();
});
$("workerLoginMethod").addEventListener("change", event => {
  if (!employerUi.whatsappLoginEnabled) { event.target.value = "email"; state.workerMethod = "email"; return; }
  state.workerMethod = event.target.value;
  $("workerLoginEmailLabel").hidden = state.workerMethod !== "email";
  $("workerLoginPhoneControl").closest("label").hidden = state.workerMethod === "email";
  $("workerTestHint").hidden = !(state.workerMethod === "email" ? employerUi.devFixedEmailOtp : employerUi.devFixedOtp);
  $("workerAuthIntro").textContent=t(state.workerMethod === "email" ? "signInIntroEmail" : "signInIntroPhone");
  $("workerSendCode").textContent=t(state.workerMethod === "email" ? "getCodeEmail" : "sendCode");
  $("workerSwitchMethod").textContent=LAUNCH_STRINGS[state.lang]?.[state.workerMethod === "email" ? "usePhone" : "useEmail"] || LAUNCH_STRINGS.en[state.workerMethod === "email" ? "usePhone" : "useEmail"];
  const available=state.workerMethod === "email" ? employerUi.emailLoginAvailable : employerUi.phoneLoginAvailable;
  $("workerMethodAvailability").hidden=available;
  $("workerMethodAvailability").textContent=t(state.workerMethod === "email" ? "emailUnavailable" : "phoneUnavailable");
  $("workerAuthError").textContent = "";
});
$("workerSwitchMethod").addEventListener("click", () => {
  state.workerMethod = state.workerMethod === "email" ? "phone" : "email";
  $("workerLoginMethod").value = state.workerMethod;
  $("workerLoginMethod").dispatchEvent(new Event("change", {bubbles:true}));
});
$("myAdsList").addEventListener("click", async e => {
  const button = e.target.closest("[data-my-ad-action]");
  if (!button) return;
  const id = button.dataset.adId, action = button.dataset.myAdAction;
  if (action === "edit") {
    button.disabled = true;
    try { await beginEditingAd((await api(`/api/account/ads/${encodeURIComponent(id)}`)).ad); }
    catch { $("myAdsError").textContent = t("eGeneric"); button.disabled = false; }
    return;
  }
  button.disabled = true;
  if (action === "remove") {
    const approved = await confirmAction({
      title: accountText(state.lang,"removeTitle"),
      message: accountText(state.lang,"removeMessage"),
      confirmLabel: accountText(state.lang,"removeConfirm"),
      cancelLabel: accountText(state.lang,"cancel"),
      lang: state.lang, trigger: button
    });
    if (!approved) { button.disabled = false; return; }
  }
  try {
    await api(`/api/account/ads/${encodeURIComponent(id)}/${action}`, action === "remove" ? "DELETE" : "POST", {});
    await openMyAds();
  } catch (error) {
    $("myAdsError").textContent = error.message === "posting_blocked" ? t("postingBlocked") : t("eGeneric");
    button.disabled = false;
  }
});
$("myAdsError").addEventListener("click", event => {
  if (event.target.closest("[data-account-retry]")) openMyAds();
});
  $("myAds").addEventListener("click", event => {
  if (!event.target.closest("#postFromMyAds,[data-account-post]")) return;
  if (!employerUi.authenticated || !employerUi.business) return openEmployer("worker");
  state.formKind = "hiring";
  state.editingAdId = null;
  state.workerAuthVisible = false;
  state.workerOtpSent = false;
  show("post");
});
$("backFromMyAds").addEventListener("click", enterFindJob);
$("workerLogout").addEventListener("click", async () => {
  const button = $("workerLogout");
  button.disabled = true;
  try {
    await api("/api/account/logout", "POST", {});
    await employerUi.refresh();
    state.myAds = [];
    await enterFindJob();
  } catch { $("myAdsError").textContent = t("eGeneric"); }
  finally { button.disabled = false; }
});
$("workerDeleteAccount").addEventListener("click", async () => {
  const button = $("workerDeleteAccount");
  button.disabled = true;
  const approved = await confirmAction({
    title: accountText(state.lang,"deleteTitle"), message: accountText(state.lang,"deleteMessage"),
    confirmLabel: accountText(state.lang,"deleteConfirm"), cancelLabel: accountText(state.lang,"keepAccount"),
    lang: state.lang, trigger: button
  });
  if (!approved) { button.disabled = false; return; }
  try {
    await api("/api/account", "DELETE", {confirm:true});
    await employerUi.refresh(); state.myAds=[]; location.assign("/");
  } catch { $("myAdsError").textContent=t("eGeneric"); button.disabled = false; }
});
$("workerLinkPhone").addEventListener("click", () => employerUi.linkPhone());
window.addEventListener("hashchange", openFromHash);
window.addEventListener("popstate", openFromHash);

// ---------- start ----------
async function startApp() {
  const initialUrl = location.href;
  state.lang = pickLang();
  const params = new URLSearchParams(location.search);
  state.kind = browseKindFromLocation();
  const contactId = params.get("contact");
  if (/^[0-9a-f-]{36}$/i.test(contactId || "")) {
    state.kind = "seeking";
    state.open = contactId;
    state.pendingContactId = contactId;
  }
  store.remove("sk-mine");
  if (/^#remove-[0-9a-f-]{36}\.[0-9a-f-]{36}$/i.test(location.hash)) {
    history.replaceState(null, "", location.pathname + location.search);
  }
  applyLang();
  initializePhoneControl($("workerLoginPhoneControl"));
  await employerUi.refresh().catch(() => {});
  await load();
  if (location.href === initialUrl && location.hash.startsWith("#ad-") && !$("browse").hidden) openFromHash();
  if (state.pendingContactId) await openEmployer("contact");
  else if (new URLSearchParams(location.search).get("account") === "1") await openEmployer("account");
  else if (params.get("post") === "seeking") {
    const url=new URL(location.href);
    url.searchParams.delete("post");
    history.replaceState(null,"",url.pathname+url.search+url.hash);
    $("workerInviteBtn").click();
  }
}

startApp();
