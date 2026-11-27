import { EMPLOYER_STRINGS } from "./employer-i18n.js?v=calm-design-1";
import { adActions, showInlineError } from "./presentation.js?v=calm-design-1";
import {
  DEFAULT_PHONE_COUNTRY,
  countryByDialCode,
  composeInternationalPhone,
  formatInternationalPhone,
  initializePhoneControl,
  isValidInternationalPhone,
  splitInternationalPhone
} from "./phone.js?v=worker-contact-samples-2";

export function createEmployerUi({ root, screenRoot, dialog, dialogTitle, api, getLanguage, areaOptions, areaLabel, jobLabel, onPostJob, onReady, onClose, onLogout, onEditAd, onAccountReady, onAccountChange, onWorkerAds, onShowBusiness, onBrowse }) {
  const model = {
    authenticated: false,
    business: null,
    jobs: [],
    loginAvailable: true,
    devFixedOtp: false,
    phone: "",
    view: "login",
    notice: "",
    invalidField: ""
  };
  let intent = "worker";
  let flowSequence = 0;

  const language = () => EMPLOYER_STRINGS[getLanguage()] || EMPLOYER_STRINGS.en;
  const text = (key, vars = {}) => String(language()[key] ?? EMPLOYER_STRINGS.en[key] ?? key)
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
    if (!model.loginAvailable) {
      root.innerHTML = `<div class="employer-panel"><p>${esc(text("comingSoon"))}</p></div>`;
      return;
    }
    const parsedPhone = splitInternationalPhone(model.phone);
    root.innerHTML = `<form data-employer-form="phone" class="employer-panel" novalidate>
      <p class="sub">${esc(text("loginIntro"))}</p>
      ${model.devFixedOtp ? `<p class="test-hint">${esc(text("devFixedOtpHint"))}</p>` : ""}
      <label>${esc(text("phone"))}<div class="phone-control" data-phone-control dir="ltr">
        <select name="phone_country" data-phone-country></select>
        <input name="phone" data-phone-number type="tel" inputmode="numeric" autocomplete="tel-national" dir="ltr" required>
      </div></label>
      <p class="err" id="employerFormError" role="alert">${esc(model.notice)}</p>
      <div class="acts"><button class="primary" type="submit">${esc(text("sendCode"))}</button></div>
    </form>`;
    initializePhoneControl(root.querySelector("[data-phone-control]"), {
      dialCode: parsedPhone?.dialCode || DEFAULT_PHONE_COUNTRY.dialCode,
      number: parsedPhone?.nationalNumber || ""
    });
  }

  function renderCode() {
    root.innerHTML = `<form data-employer-form="code" class="employer-panel" novalidate>
      <p class="sub">${esc(text("codeSent"))}</p>
      ${model.devFixedOtp ? `<p class="test-hint">${esc(text("devFixedOtpHint"))}</p>` : ""}
      <label>${esc(text("code"))}<input name="code" inputmode="numeric" autocomplete="one-time-code" dir="ltr" pattern="[0-9]{6}" maxlength="6" required></label>
      <p class="err" id="employerFormError" role="alert">${esc(model.notice)}</p>
      <div class="acts"><button class="primary" type="submit">${esc(text("verifyCode"))}</button><button type="button" data-employer-action="back">${esc(text("back"))}</button></div>
    </form>`;
  }

  function renderProfile() {
    const business = model.business || {};
    const phone = splitInternationalPhone(model.phone);
    const options = areaOptions().map(area =>
      `<option value="${esc(area)}"${business.area === area ? " selected" : ""}>${esc(areaLabel(area))}</option>`
    ).join("");
    root.innerHTML = `<form data-employer-form="profile" class="employer-panel" novalidate>
      <p class="sub">${esc(text("profileIntro"))}</p>
      <label>${esc(text("businessName"))}<input name="name" maxlength="80" value="${esc(business.name || "")}" required></label>
      <label>${esc(text("area"))}<select name="area" required><option value="">${esc(text("area"))}</option>${options}</select></label>
      <label>${esc(text("about"))}<textarea name="about" maxlength="180" required>${esc(business.about || "")}</textarea></label>
      <label>${esc(text("instagram"))}<input name="instagram" maxlength="31" autocomplete="off" dir="ltr" value="${esc(business.instagram ? `@${business.instagram}` : "")}"></label>
      <label>${esc(text("phone"))}<div class="phone-control phone-control-static" dir="ltr">
        <span class="phone-code">${phone ? `${phone.country.flag} +${phone.dialCode}` : ""}</span>
        <span class="phone-national" dir="ltr">${esc(phone?.nationalNumber || formatInternationalPhone(model.phone))}</span>
      </div></label>
      <p class="err" id="employerFormError" role="alert">${esc(model.notice)}</p>
      <div class="acts"><button class="primary" type="submit">${esc(business.id ? text("save") : text("saveProfile"))}</button><button type="button" class="text-button" data-employer-action="back">${esc(text("back"))}</button></div>
    </form>`;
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
        <h1 tabindex="-1">${esc(text("dashboardTitle"))}</h1>
        <button type="button" class="primary" data-employer-action="post">${esc(text("postOpening"))}</button>
      </div>
      <section class="account-card business-summary" aria-label="${esc(text("profileTitle"))}">
        <div class="account-heading">
          <div><h2 dir="auto">${esc(business.name)}</h2><p>${esc(areaLabel(business.area))}</p></div>
          <button type="button" class="text-button" data-employer-action="edit">${esc(text("editShort"))}</button>
        </div>
        <p dir="auto">${esc(business.about)}</p>
        <p class="account-contact" dir="ltr">${esc(formatInternationalPhone(business.whatsapp))}</p>
        <div class="profile-links">
          <a href="/b/${encodeURIComponent(business.slug)}?lang=${encodeURIComponent(getLanguage())}">${esc(text("businessPage"))}</a>
          ${business.instagram ? `<a href="https://www.instagram.com/${encodeURIComponent(business.instagram)}/" rel="nofollow">@${esc(business.instagram)}</a>` : ""}
        </div>
      </section>
      <section class="account-jobs" aria-labelledby="businessJobsTitle">
        <h2 id="businessJobsTitle">${esc(text("jobs"))}</h2>
        <ul class="management-list">${jobs || `<li class="empty"><h3>${esc(text("noJobsTitle"))}</h3><p>${esc(text("noJobs"))}</p></li>`}</ul>
      </section>
      <p class="err" role="status">${esc(model.notice)}</p>
      <div class="account-footer">
        <button type="button" class="text-button" data-employer-action="worker-ads">${esc(text("workerAds"))}</button>
        <button type="button" class="text-button quiet" data-employer-action="logout">${esc(text("logout"))}</button>
      </div>
    </div>`;
  }

  function render() {
    if (model.view === "code") renderCode();
    else if (model.view === "profile") renderProfile();
    else if (model.view === "dashboard") renderDashboard();
    else renderLogin();
    if (dialogTitle) {
      const titleKey = model.view === "dashboard" ? "dashboardTitle" : model.view === "profile" ? "profileTitle" : "loginTitle";
      dialogTitle.textContent = text(titleKey);
    }
    applyInvalidField();
    onAccountChange?.({ authenticated: model.authenticated, business: model.business, phone: model.phone });
  }

  async function refresh() {
    const data = await api("/api/account/me");
    model.authenticated = Boolean(data.authenticated);
    model.loginAvailable = data.loginAvailable !== false;
    model.devFixedOtp = data.devFixedOtp === true;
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
        model.phone = data.phone || model.business?.phone || model.phone;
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
      } else if (form.dataset.employerForm === "code") {
        const code = String(values.code || "").trim();
        if (!/^\d{6}$/.test(code)) {
          model.notice = text("codeRequired");
          model.invalidField = "code";
          return;
        }
        const result = await api("/api/account/otp/verify", "POST", {
          phone: model.phone,
          code
        });
        model.authenticated = true;
        model.business = result.business || null;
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
        const result = await api("/api/account/business", "PUT", {
          name,
          area,
          about,
          instagram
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
      if (error.message === "login_coming_soon") model.notice = text("comingSoon");
      else if (error.message === "phone_invalid") {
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
      if (model.view === "code") {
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
      model.view = "login";
      model.notice = "";
      model.invalidField = "";
      render();
      dialog.close();
      await onLogout?.();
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
    } catch {
      model.notice = text("genericError");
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
    enterWorker,
    close,
    render,
    refresh,
    text,
    get business() { return model.business; },
    get devFixedOtp() { return model.devFixedOtp; },
    get phone() { return model.phone; },
    get authenticated() { return model.authenticated; }
  };
}
