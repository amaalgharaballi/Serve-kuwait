import { EMPLOYER_STRINGS } from "./employer-i18n.js?v=employer-actions-1";
import { LAUNCH_STRINGS } from "./launch-i18n.js?v=launch-2";
import { adActions, showInlineError } from "./presentation.js?v=calm-design-1";
import { bilingualHeadingContent } from "./brand.js?v=wave-single-1";
import { triggerDomeSuccess } from "./page-behavior.js?v=brand-2";
import {
  DEFAULT_PHONE_COUNTRY,
  countryByDialCode,
  composeInternationalPhone,
  formatInternationalPhone,
  initializePhoneControl,
  isValidInternationalPhone,
  splitInternationalPhone
} from "./phone.js?v=launch-2";

export function createEmployerUi({ root, screenRoot, dialog, dialogTitle, api, getLanguage, areaOptions, areaLabel, jobLabel, onPostJob, onReady, onClose, onLogout, onEditAd, onAccountReady, onAccountChange, onWorkerAds, onShowBusiness, onBrowse }) {
  const model = {
    authenticated: false,
    business: null,
    jobs: [],
    loginAvailable: true,
    devFixedOtp: false,
    devFixedEmailOtp: false,
    phone: "",
    email: "",
    defaultMethod: "phone",
    phoneLoginAvailable: true,
    emailLoginAvailable: false,
    method: "phone",
    view: "login",
    notice: "",
    invalidField: ""
  };
  let intent = "worker";
  let flowSequence = 0;

  const language = () => EMPLOYER_STRINGS[getLanguage()] || EMPLOYER_STRINGS.en;
  const text = (key, vars = {}) => String(language()[key] ?? EMPLOYER_STRINGS.en[key] ?? LAUNCH_STRINGS[getLanguage()]?.[key] ?? LAUNCH_STRINGS.en[key] ?? key)
    .replace(/\{(\w+)\}/g, (match, name) => vars[name] ?? match);
  const formatWait = seconds => {
    const wait = Math.max(1, Number(seconds) || 1);
    return wait >= 60
      ? `${Math.ceil(wait / 60)} ${text("minutes")}`
      : `${wait} ${text("seconds")}`;
  };
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
  const bilingual = (english, arabic, localized) => `${bilingualHeadingContent(english, arabic)}${["en", "ar"].includes(getLanguage()) ? "" : `<span class="heading-localized" lang="${esc(getLanguage())}">${esc(localized)}</span>`}`;

  function applyInvalidField() {
    const form = root.querySelector("form");
    if (!form || !model.invalidField) return;
    const field = form.elements.namedItem(model.invalidField);
    const target = field && !field.nodeType && field.length ? field[0] : field;
    if (!target) return;
    target.setAttribute("aria-invalid", "true");
    (target.closest("label") || target).classList.add("field-invalid");
    if (model.notice) {
      showInlineError(target, model.notice);
      const summary = form.querySelector(".err");
      if (summary) summary.textContent = "";
    }
    target.focus?.({ preventScroll: true });
    target.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }

  function renderLogin() {
    const parsedPhone = splitInternationalPhone(model.phone);
    if (!model.method) model.method = model.defaultMethod;
    root.innerHTML = `<form data-employer-form="identity" class="employer-panel" novalidate>
      ${(model.method === "email" ? model.devFixedEmailOtp : model.devFixedOtp) ? `<p class="test-hint">${esc(text("devFixedOtpHint"))}</p>` : ""}
      <p class="sub" data-login-intro>${esc(text(model.method === "email" ? "signInIntroEmail" : "signInIntroPhone"))}</p>
      <label>${esc(text("signInMethod"))}<select name="method" data-login-method><option value="email"${model.method === "email" ? " selected" : ""}${!model.emailLoginAvailable ? " disabled" : ""}>${esc(text("methodEmail"))}</option><option value="phone"${model.method === "phone" ? " selected" : ""}${!model.phoneLoginAvailable ? " disabled" : ""}>${esc(text("methodPhone"))}</option></select></label>
      <button type="button" class="text-button" data-method-toggle>${esc(text(model.method === "email" ? "usePhone" : "useEmail"))}</button>
      <p class="small" data-login-availability${(model.method === "email" ? model.emailLoginAvailable : model.phoneLoginAvailable) ? " hidden" : ""}>${esc(text(model.method === "email" ? "emailUnavailable" : "phoneUnavailable"))}</p>
      <label data-login-email${model.method !== "email" ? " hidden" : ""}>${esc(text("email"))}<input name="email" type="email" autocomplete="email" value="${esc(model.email)}" dir="ltr"></label>
      <label data-login-phone${model.method !== "phone" ? " hidden" : ""}>${esc(text("phone"))}<div class="phone-control" data-phone-control dir="ltr">
        <select name="phone_country" data-phone-country></select>
        <input name="phone" data-phone-number type="tel" inputmode="numeric" autocomplete="tel-national" dir="ltr" required>
      </div></label>
      <p class="err" id="employerFormError" role="alert">${esc(model.notice)}</p>
      <div class="acts"><button class="primary" type="submit">${esc(text(model.method === "email" ? "getCodeEmail" : "sendCode"))}</button></div>
    </form>`;
    initializePhoneControl(root.querySelector("[data-phone-control]"), {
      dialCode: parsedPhone?.dialCode || DEFAULT_PHONE_COUNTRY.dialCode,
      number: parsedPhone?.nationalNumber || ""
    });
    root.querySelector("[data-login-method]").addEventListener("change", event => {
      model.method = event.target.value;
      root.querySelector("[data-login-email]").hidden = model.method !== "email";
      root.querySelector("[data-login-phone]").hidden = model.method !== "phone";
      root.querySelector(".err").textContent = "";
      root.querySelector("[data-login-intro]").textContent=text(model.method === "email" ? "signInIntroEmail" : "signInIntroPhone");
      root.querySelector("[data-login-availability]").textContent=text(model.method === "email" ? "emailUnavailable" : "phoneUnavailable");
      root.querySelector("[data-login-availability]").hidden=model.method === "email" ? model.emailLoginAvailable : model.phoneLoginAvailable;
      root.querySelector('[type="submit"]').textContent=text(model.method === "email" ? "getCodeEmail" : "sendCode");
      const hint=root.querySelector(".test-hint");
      if (hint) hint.hidden=!(model.method === "email" ? model.devFixedEmailOtp : model.devFixedOtp);
      root.querySelector("[data-method-toggle]").textContent=text(model.method === "email" ? "usePhone" : "useEmail");
    });
    root.querySelector("[data-method-toggle]").addEventListener("click", () => {
      const select=root.querySelector("[data-login-method]");
      select.value=model.method==="email"?"phone":"email";
      select.dispatchEvent(new Event("change",{bubbles:true}));
    });
  }

  function renderCode() {
    root.innerHTML = `<form data-employer-form="code" class="employer-panel" novalidate>
      <p class="sub">${esc(text(model.method === "email" ? "codeSentEmail" : "codeSentPhone"))}</p>
      ${model.method === "email" ? (model.devFixedEmailOtp ? `<p class="test-hint">${esc(text("devFixedOtpHint"))}</p>` : "") : (model.devFixedOtp ? `<p class="test-hint">${esc(text("devFixedOtpHint"))}</p>` : "")}
      <label>${esc(text("code"))}<input name="code" inputmode="numeric" autocomplete="one-time-code" dir="ltr" pattern="[0-9]{6}" maxlength="6" required></label>
      <p class="err" id="employerFormError" role="alert">${esc(model.notice)}</p>
      <div class="acts"><button class="primary" type="submit">${esc(text("verifyCode"))}</button><button type="button" data-employer-action="back">${esc(text("back"))}</button></div>
    </form>`;
  }

  function renderLinkPhone() {
    root.innerHTML = `<form data-employer-form="link-phone" class="employer-panel" novalidate>
      <p class="sub">${esc(text("verifyWhatsApp"))}</p>
      <label>${esc(text("phone"))}<div class="phone-control" data-link-phone dir="ltr"><select name="phone_country" data-phone-country></select><input name="phone" data-phone-number type="tel" inputmode="numeric" autocomplete="tel-national" required></div></label>
      <p class="err" role="alert">${esc(model.notice)}</p>
      <div class="acts"><button class="primary" type="submit">${esc(text("sendCode"))}</button><button type="button" data-employer-action="back">${esc(text("back"))}</button></div>
    </form>`;
    initializePhoneControl(root.querySelector("[data-link-phone]"));
  }

  function renderLinkCode() {
    root.innerHTML = `<form data-employer-form="link-code" class="employer-panel" novalidate>
      <p class="sub">${esc(text("codeSent"))}</p>
      ${model.devFixedOtp ? `<p class="test-hint">${esc(text("devFixedOtpHint"))}</p>` : ""}
      <label>${esc(text("code"))}<input name="code" inputmode="numeric" autocomplete="one-time-code" dir="ltr" pattern="[0-9]{6}" maxlength="6" required></label>
      <p class="err" role="alert">${esc(model.notice)}</p>
      <div class="acts"><button class="primary" type="submit">${esc(text("verifyCode"))}</button><button type="button" data-employer-action="back">${esc(text("back"))}</button></div>
    </form>`;
  }

  function renderProfile() {
    const business = model.business || {};
    const phone = splitInternationalPhone(business.whatsapp || model.phone);
    const options = areaOptions().map(area =>
      `<option value="${esc(area)}"${business.area === area ? " selected" : ""}>${esc(areaLabel(area))}</option>`
    ).join("");
    root.innerHTML = `<form data-employer-form="profile" class="employer-panel" novalidate>
      <p class="sub">${esc(text("profileIntro"))}</p>
      <label>${esc(text("businessName"))}<input name="name" maxlength="80" value="${esc(business.name || "")}" required></label>
      <label>${esc(text("area"))}<select name="area" required><option value="">${esc(text("area"))}</option>${options}</select></label>
      <label>${esc(text("about"))}<textarea name="about" maxlength="180" required>${esc(business.about || "")}</textarea></label>
      <label>${esc(text("instagram"))}<input name="instagram" maxlength="31" autocomplete="off" dir="ltr" value="${esc(business.instagram ? `@${business.instagram}` : "")}"></label>
      <label>${esc(text("contactWhatsApp"))}<div class="phone-control" data-business-phone dir="ltr">
        <select name="whatsapp_country" data-phone-country></select>
        <input name="whatsapp_number" data-phone-number type="tel" inputmode="numeric" autocomplete="tel-national" value="${esc(phone?.nationalNumber || "")}" required>
      </div></label>
      <p class="err" id="employerFormError" role="alert">${esc(model.notice)}</p>
      <div class="acts"><button class="primary" type="submit">${esc(business.id ? text("save") : text("saveProfile"))}</button><button type="button" class="text-button" data-employer-action="back">${esc(text("back"))}</button></div>
    </form>`;
    initializePhoneControl(root.querySelector("[data-business-phone]"), {
      dialCode: phone?.dialCode || DEFAULT_PHONE_COUNTRY.dialCode,
      number: phone?.nationalNumber || ""
    });
  }

  function jobState(job) {
    if (job.hidden) return text("jobHidden");
    if (new Date(job.expires_at).getTime() <= Date.now()) return text("jobExpired");
    return text("jobLive");
  }

  function renderDashboard() {
    const business = model.business;
    if (!business) { screenRoot.innerHTML = ""; return; }
    const jobs = model.jobs.map(job => `<li class="management-row">
      <div class="row-main">
        <h3><a href="/a/${encodeURIComponent(job.id)}?lang=${encodeURIComponent(getLanguage())}">${esc(jobLabel(job.job_title))}</a></h3>
        <p><span class="ad-status ${job.hidden || new Date(job.expires_at).getTime() <= Date.now() ? "inactive" : ""}">${esc(jobState(job))}</span><span aria-hidden="true"> · </span>${esc(areaLabel(job.area))}</p>
        <p class="inline-stats">${esc(text("viewsShort", { n: Number(job.views) || 0 }))}<span aria-hidden="true"> · </span>${esc(text("tapsShort", { n: Number(job.contact_taps) || 0 }))}</p>
      </div>
      <div class="row-tools">${adActions({
        id: job.id, label: text("actionsFor", { title: jobLabel(job.job_title) }), attribute: "data-employer-action",
        actions: [
          { value: "edit", label: text("editAd") },
          ...(!job.hidden ? [{ value: "renew", label: text("renew") }] : []),
          { value: "remove", label: text("remove") }
        ]
      })}</div>
    </li>`).join("");
    screenRoot.innerHTML = `<div class="account-layout">
      <button type="button" class="text-button back-link" data-employer-action="browse">${esc(text("backToListings"))}</button>
      <div class="screen-heading">
        <h1 tabindex="-1">${bilingual("My business", "نشاطي التجاري", text("dashboardTitle"))}</h1>
        <button type="button" class="primary" data-employer-action="post">${esc(text("postOpening"))}</button>
      </div>
      <section class="account-card business-summary" aria-label="${esc(text("profileTitle"))}">
        <div class="account-heading">
          <div><h2 dir="auto">${esc(business.name)}</h2><p>${esc(areaLabel(business.area))}</p></div>
          <button type="button" class="text-button" data-employer-action="edit">${esc(text("editShort"))}</button>
        </div>
        <p dir="auto">${esc(business.about)}</p>
        <div class="account-identities">${model.email ? `<span dir="ltr">${esc(text("email"))}: ${esc(model.email)} · ${esc(text("verified"))}</span>` : ""}${model.phone ? `<span dir="ltr">${esc(text("phone"))}: ${esc(formatInternationalPhone(model.phone))} · ${esc(text("verified"))}</span>` : ""}</div>
        ${!model.phone ? `<button type="button" class="text-button" data-employer-action="link-phone">${esc(text("verifyWhatsApp"))}</button>` : ""}
        <p class="account-contact" dir="ltr">${esc(formatInternationalPhone(business.whatsapp))}</p>
        <div class="profile-links">
          <a href="/b/${encodeURIComponent(business.slug)}?lang=${encodeURIComponent(getLanguage())}">${esc(text("businessPage"))}</a>
          ${business.instagram ? `<a href="https://www.instagram.com/${encodeURIComponent(business.instagram)}/" rel="nofollow">@${esc(business.instagram)}</a>` : ""}
        </div>
      </section>
      <section class="account-jobs" aria-labelledby="businessJobsTitle">
        <h2 id="businessJobsTitle">${bilingual("Jobs", "الوظائف", text("jobs"))}</h2>
        <ul class="management-list">${jobs || `<li class="empty"><h3>${esc(text("noJobsTitle"))}</h3><p>${esc(text("noJobs"))}</p></li>`}</ul>
      </section>
      <p class="err" role="status">${esc(model.notice)}</p>
      <div class="account-footer">
        <button type="button" class="text-button" data-employer-action="worker-ads">${esc(text("workerAds"))}</button>
        <button type="button" class="text-button danger-button" data-employer-action="delete-account">${esc(text("deleteAccount"))}</button>
        <button type="button" class="text-button quiet" data-employer-action="logout">${esc(text("logout"))}</button>
      </div>
    </div>`;
  }

  function render() {
    if (model.view === "code") renderCode();
    else if (model.view === "link-phone") renderLinkPhone();
    else if (model.view === "link-code") renderLinkCode();
    else if (model.view === "profile") renderProfile();
    else if (model.view === "dashboard") renderDashboard();
    else renderLogin();
    if (dialogTitle) {
      const titleKey = model.view === "dashboard" ? "dashboardTitle" : model.view === "profile" ? "profileTitle" : model.view.startsWith("link-") ? "verifyWhatsApp" : "loginTitle";
      const headings = {
        dashboardTitle: ["My business", "نشاطي التجاري"],
        profileTitle: ["Business profile", "ملف النشاط التجاري"],
        verifyWhatsApp: ["Verify WhatsApp", "تأكيد واتساب"],
        loginTitle: ["Sign in", "تسجيل الدخول"]
      };
      const [english, arabic] = headings[titleKey] || [text(titleKey), text(titleKey)];
      dialogTitle.innerHTML = `${bilingualHeadingContent(english, arabic)}${["en", "ar"].includes(getLanguage()) ? "" : `<span class="heading-localized" lang="${esc(getLanguage())}">${esc(text(titleKey))}</span>`}`;
    }
    applyInvalidField();
    onAccountChange?.({ authenticated: model.authenticated, business: model.business, phone: model.phone });
  }

  async function refresh() {
    const data = await api("/api/account/me");
    model.authenticated = Boolean(data.authenticated);
    model.loginAvailable = data.loginAvailable !== false;
    model.devFixedOtp = data.devFixedOtp === true;
    model.devFixedEmailOtp = data.devFixedEmailOtp === true;
    model.email = data.email || "";
    model.defaultMethod = data.defaultMethod || (data.whatsappConfigured ? "phone" : "email");
    model.phoneLoginAvailable = data.phoneLoginAvailable !== false;
    model.emailLoginAvailable = data.emailLoginAvailable === true;
    if (!model.authenticated) model.method = model.defaultMethod;
    model.business = data.business || null;
    model.phone = data.phone || "";
    model.notice = "";
    model.invalidField = "";
    if (!model.authenticated) model.view = "login";
    else if (!model.business) model.view = "profile";
    else {
      model.view = "dashboard";
      try {
        await loadJobs();
      } catch {
        model.jobs = [];
        model.notice = text("genericError");
      }
    }
    render();
  }

  async function loadJobs() {
    if (!model.business) {
      model.jobs = [];
      return;
    }
    const data = await api("/api/employer/ads");
    model.jobs = Array.isArray(data.ads) ? data.ads : [];
  }

  async function open(nextIntent = "worker") {
    intent = ["manage", "contact", "account"].includes(nextIntent) ? nextIntent : "worker";
    const currentSequence = ++flowSequence;
    model.notice = "";
    model.invalidField = "";
    try {
      await refresh();
      if (currentSequence !== flowSequence) return;
      if (intent === "manage" && model.business) {
        if (dialog.open) dialog.close();
        onShowBusiness?.();
        return;
      }
      if (intent === "account" && model.authenticated) {
        dialog.close();
        await onAccountReady?.(model.business);
        return;
      }
      if (intent !== "manage" && model.business) {
        dialog.close();
        await onReady?.(intent);
        return;
      }
      if (!dialog.open) dialog.showModal();
    } catch {
      model.authenticated = false;
      model.business = null;
      model.jobs = [];
      model.view = "login";
      model.notice = text("genericError");
      render();
      if (!dialog.open) dialog.showModal();
    }
  }

  async function enterWorker() {
    if (model.authenticated) {
      try {
        const data = await api("/api/account/me");
        model.authenticated = Boolean(data.authenticated);
        model.devFixedOtp = data.devFixedOtp === true;
        model.business = data.business || null;
        model.phone = data.phone || "";
        model.email = data.email || "";
        await onReady?.();
        return;
      } catch {
        model.authenticated = false;
        model.business = null;
        model.jobs = [];
      }
    }
    await open("worker");
  }

  function close() {
    flowSequence++;
    if (dialog.open) dialog.close();
    model.notice = "";
    model.invalidField = "";
    onClose?.(intent, model.business);
  }

  function linkPhone() {
    if (!model.authenticated) return open("account");
    intent="account"; model.view="link-phone"; model.notice=""; model.invalidField="";
    render(); if (!dialog.open) dialog.showModal();
  }

  async function completeLogin() {
    if (intent !== "manage" && model.business) {
      dialog.close();
      await onReady?.(intent);
      return;
    }
    model.view = "dashboard";
    render();
    dialog.close();
    onShowBusiness?.();
  }

  async function submit(event) {
    event.preventDefault();
    const form = event.target;
    const values = Object.fromEntries(new FormData(form));
    const previousView = model.view;
    const submitButton = form.querySelector('[type="submit"]');
    if (submitButton) submitButton.disabled = true;
    model.notice = "";
    model.invalidField = "";

    try {
      if (form.dataset.employerForm === "phone") {
        const country = countryByDialCode(values.phone_country);
        model.phone = composeInternationalPhone(country.dialCode, values.phone);
        if (!isValidInternationalPhone(model.phone)) {
          model.notice = text("phoneInvalid", { digits: country.length, code: country.dialCode });
          model.invalidField = "phone";
          return;
        }
        await api("/api/account/otp/request", "POST", { phone: model.phone });
        model.view = "code";
        model.notice = "";
        model.invalidField = "";
      } else if (form.dataset.employerForm === "identity") {
        model.method = values.method;
        if (model.method === "email") {
          model.email = String(values.email || "").trim();
          if (!model.emailLoginAvailable) { model.notice=""; return; }
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(model.email)) { model.notice=text("emailInvalid"); model.invalidField="email"; return; }
          await api("/api/account/otp/request","POST",{method:"email",email:model.email,lang:getLanguage()});
        } else {
          const country=countryByDialCode(values.phone_country);
          model.phone=composeInternationalPhone(country.dialCode,values.phone);
          if (!model.phoneLoginAvailable) { model.notice=""; return; }
          if (!isValidInternationalPhone(model.phone)) { model.notice=text("phoneInvalid",{digits:country.length,code:country.dialCode}); model.invalidField="phone"; return; }
          await api("/api/account/otp/request","POST",{method:"phone",phone:model.phone,lang:getLanguage()});
        }
        model.view="code"; model.notice=""; model.invalidField="";
      } else if (form.dataset.employerForm === "link-phone") {
        const country=countryByDialCode(values.phone_country);
        model.linkPhone=composeInternationalPhone(country.dialCode,values.phone);
        if (!isValidInternationalPhone(model.linkPhone)) {
          model.notice=text("phoneInvalid",{digits:country.length,code:country.dialCode});
          model.invalidField="phone"; return;
        }
        await api("/api/account/otp/request","POST",{method:"phone",phone:model.linkPhone,lang:getLanguage(),link:true});
        model.view="link-code"; model.notice=""; model.invalidField="";
      } else if (form.dataset.employerForm === "link-code") {
        const code=String(values.code||"").trim();
        if (!/^\d{6}$/.test(code)) { model.notice=text("codeRequired"); model.invalidField="code"; return; }
        const linked=await api("/api/account/otp/verify","POST",{method:"phone",phone:model.linkPhone,code,lang:getLanguage(),link:true});
        triggerDomeSuccess();
        model.phone=linked.phone||model.linkPhone;
        await refresh();
        dialog.close();
        await onAccountReady?.(model.business);
        return;
      } else if (form.dataset.employerForm === "code") {
        const code = String(values.code || "").trim();
        if (!/^\d{6}$/.test(code)) {
          model.notice = text("codeRequired");
          model.invalidField = "code";
          return;
        }
        const result = await api("/api/account/otp/verify", "POST", model.method === "email"
          ? {method:"email",email:model.email,code,lang:getLanguage()}
          : {method:"phone",phone:model.phone,code,lang:getLanguage()});
        triggerDomeSuccess();
        model.authenticated = true;
        model.business = result.business || null;
        model.email = result.email || "";
        model.phone = result.phone || "";
        model.invalidField = "";
        if (intent === "account") {
          if (model.business) await loadJobs();
          dialog.close();
          await onAccountReady?.(model.business);
        } else if (model.business) {
          await loadJobs();
          await completeLogin();
        } else model.view = "profile";
      } else if (form.dataset.employerForm === "profile") {
        const name = String(values.name || "").trim();
        const area = String(values.area || "").trim();
        const about = String(values.about || "").trim();
        const instagram = String(values.instagram || "").trim().replace(/^@/, "");
        const whatsappCountry = countryByDialCode(values.whatsapp_country);
        const whatsapp = composeInternationalPhone(values.whatsapp_country, values.whatsapp_number);
        if (name.length < 2 || name.length > 80) {
          model.notice = text("businessNameInvalid");
          model.invalidField = "name";
          return;
        }
        if (!areaOptions().includes(area)) {
          model.notice = text("areaInvalid");
          model.invalidField = "area";
          return;
        }
        if (about.length < 2 || about.length > 180) {
          model.notice = text("aboutInvalid");
          model.invalidField = "about";
          return;
        }
        if (instagram && !/^[A-Za-z0-9._]{1,30}$/.test(instagram)) {
          model.notice = text("instagramInvalid");
          model.invalidField = "instagram";
          return;
        }
        if (!isValidInternationalPhone(whatsapp)) {
          model.notice = text("phoneInvalid", { digits: whatsappCountry.length, code: whatsappCountry.dialCode });
          model.invalidField = "whatsapp_number";
          return;
        }
        const result = await api("/api/account/business", "PUT", {
          name,
          area,
          about,
          instagram,
          whatsapp
        });
        model.business = result.business;
        model.invalidField = "";
        await loadJobs();
        if (intent !== "manage") {
          dialog.close();
          await onReady?.(intent);
        } else {
          model.view = "dashboard";
          model.notice = text("profileSaved");
          dialog.close();
          onShowBusiness?.();
        }
      }
    } catch (error) {
      if (error.message === "posting_blocked") model.notice = text("postingBlocked");
      else if (error.message === "login_coming_soon") model.notice = text("comingSoon");
      else if (error.message === "email_unavailable") model.notice = text("emailUnavailable");
      else if (error.message === "email_invalid") { model.notice = text("emailInvalid"); model.invalidField="email"; }
      else if (error.message === "identity_in_use") model.notice = text("identityInUse");
      else if (error.message === "link_session_required") model.notice = text("linkSessionRequired");
      else if (error.message === "phone_invalid" || error.details?.field === "whatsapp") {
        if (form.dataset.employerForm === "profile") {
          const country=countryByDialCode(form.elements.whatsapp_country?.value);
          model.notice=text("phoneInvalid",{digits:country.length,code:country.dialCode});
          model.invalidField="whatsapp_number";
          return;
        }
        const country = countryByDialCode(form.elements.phone_country?.value);
        model.notice = text("phoneInvalid", { digits: country.length, code: country.dialCode });
        model.invalidField = error.details?.field || "phone";
      }
      else if (error.message === "rate_limited") {
        model.notice = text("rateLimited", { wait: formatWait(error.details?.retryAfterSeconds) });
        model.invalidField = error.details?.field || "phone";
      } else if (error.message === "otp_invalid") {
        model.notice = text("codeInvalid") + (Number.isFinite(error.details?.attemptsRemaining)
          ? ` ${text("attemptsLeft", { n: error.details.attemptsRemaining })}` : "");
        model.invalidField = error.details?.field || "code";
      } else if (error.message === "otp_expired") {
        model.notice = text("codeExpired");
        model.invalidField = error.details?.field || "code";
      } else if (error.message === "otp_delivery_failed") {
        model.notice = text("deliveryFailed");
        model.invalidField = error.details?.field || "phone";
      } else if (error.message === "business_invalid") {
        const field = error.details?.field || "name";
        const messages = { name: "businessNameInvalid", area: "areaInvalid", about: "aboutInvalid", instagram: "instagramInvalid" };
        model.notice = text(messages[field] || "businessNameInvalid");
        model.invalidField = field;
      }
      else model.notice = text("genericError");
    } finally {
      render();
      if (model.view === previousView) {
        const currentForm = root.querySelector("form");
        for (const [name, value] of Object.entries(values)) {
          const control = currentForm?.elements.namedItem(name);
          if (control?.nodeType) control.value = value;
        }
      }
    }
  }

  async function click(event) {
    const button = event.target.closest("[data-employer-action]");
    if (!button) return;
    const action = button.dataset.employerAction;
    if (action === "back") {
      if (model.view === "link-code") {
        model.view="link-phone"; model.notice=""; model.invalidField=""; render();
      } else if (model.view.startsWith("link-")) {
        model.view=model.business?"dashboard":"login"; model.notice=""; model.invalidField=""; render();
      } else if (model.view === "code") {
        model.view = "login";
        model.notice = "";
        model.invalidField = "";
        render();
      } else if (model.view === "profile" && model.business) {
        model.view = "dashboard";
        model.notice = "";
        model.invalidField = "";
        render();
        dialog.close();
        onShowBusiness?.();
      } else close();
      return;
    }
    if (action === "close") {
      close();
      return;
    }
    if (action === "browse") {
      onBrowse?.();
      return;
    }
    if (action === "worker-ads") {
      dialog.close();
      await onWorkerAds?.();
      return;
    }
    if (action === "edit" && !button.dataset.adId) {
      model.view = "profile";
      model.notice = "";
      model.invalidField = "";
      render();
      if (!dialog.open) dialog.showModal();
      return;
    }
    if (action === "link-phone") {
      model.view="link-phone"; model.notice=""; model.invalidField=""; render();
      if (!dialog.open) dialog.showModal();
      return;
    }
    if (action === "post") {
      if (!model.business) {
        model.view = "profile";
        model.notice = text("profileRequired");
        render();
      } else {
        dialog.close();
        onPostJob();
      }
      return;
    }
    if (action === "logout") {
      try { await api("/api/account/logout", "POST", {}); }
      catch { model.notice = text("genericError"); render(); return; }
      model.authenticated = false;
      model.business = null;
      model.jobs = [];
      model.phone = "";
      model.email = "";
      model.view = "login";
      model.notice = "";
      model.invalidField = "";
      render();
      dialog.close();
      await onLogout?.();
      return;
    }
    if (action === "delete-account") {
      if (!window.confirm(text("deleteAccountConfirm"))) return;
      try {
        await api("/api/account", "DELETE", { confirm: true });
        model.authenticated = false; model.business = null; model.jobs = []; model.phone = ""; model.email = "";
        dialog.close(); location.assign("/");
      } catch { model.notice = text("genericError"); render(); }
      return;
    }
    const adId = button.dataset.adId;
    if (!adId) return;
    if (action === "remove" && !window.confirm(text("removeConfirm"))) return;
    button.disabled = true;
    try {
      if (action === "edit") {
        const data = await api(`/api/account/ads/${encodeURIComponent(adId)}`);
        dialog.close();
        await onEditAd?.(data.ad);
        return;
      }
      await api(`/api/account/ads/${encodeURIComponent(adId)}/${action}`, action === "remove" ? "DELETE" : "POST", {});
      await loadJobs();
      model.notice = "";
    } catch (error) {
      model.notice = error.message === "posting_blocked" ? text("postingBlocked") : text("genericError");
    }
    render();
  }

  root.addEventListener("submit", submit);
  root.addEventListener("click", click);
  screenRoot.addEventListener("click", click);
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("click", event => {
    if (event.target === dialog) close();
  });

  return {
    open,
    linkPhone,
    enterWorker,
    close,
    render,
    refresh,
    text,
    get business() { return model.business; },
    get devFixedOtp() { return model.devFixedOtp; },
    get devFixedEmailOtp() { return model.devFixedEmailOtp; },
    get phone() { return model.phone; },
    get email() { return model.email; },
    get defaultMethod() { return model.defaultMethod; },
    get phoneLoginAvailable() { return model.phoneLoginAvailable; },
    get emailLoginAvailable() { return model.emailLoginAvailable; },
    get authenticated() { return model.authenticated; }
  };
}
