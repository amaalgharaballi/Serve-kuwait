import { EMPLOYER_STRINGS } from "./employer-i18n.js?v=shared-accounts-2";
import {
  DEFAULT_PHONE_COUNTRY,
  countryByDialCode,
  composeInternationalPhone,
  formatInternationalPhone,
  initializePhoneControl,
  isValidInternationalPhone,
  splitInternationalPhone
} from "./phone.js?v=worker-contact-samples-2";

export function createEmployerUi({ root, dialog, dialogTitle, api, getLanguage, areaOptions, areaLabel, jobLabel, onPostJob, onReady, onClose, onLogout, onEditAd, onAccountReady, onAccountChange, onWorkerAds }) {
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
    target.focus?.({ preventScroll: true });
    target.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }

  function renderLogin() {
    if (!model.loginAvailable) {
      root.innerHTML = `<div class="ok employer-panel"><h1>${esc(text("loginTitle"))}</h1><p>${esc(text("comingSoon"))}</p></div>`;
      return;
    }
    const parsedPhone = splitInternationalPhone(model.phone);
    root.innerHTML = `<form data-employer-form="phone" class="employer-panel" novalidate>
      <h1>${esc(text("loginTitle"))}</h1>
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
      <h1>${esc(text("loginTitle"))}</h1>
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
      <h1>${esc(text("profileTitle"))}</h1>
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
      <div class="acts"><button class="primary" type="submit">${esc(business.id ? text("save") : text("saveProfile"))}</button><button type="button" data-employer-action="back">${esc(text("back"))}</button></div>
    </form>`;
  }

  function jobState(job) {
    if (job.hidden) return text("jobHidden");
    if (new Date(job.expires_at).getTime() <= Date.now()) return text("jobExpired");
    return text("jobLive");
  }

  function renderDashboard() {
    const business = model.business;
    const jobs = model.jobs.map(job => `<li class="employer-job">
      <h3><a href="/a/${encodeURIComponent(job.id)}">${esc(jobLabel(job.job_title))}</a></h3>
      <p>${esc(areaLabel(job.area))} · ${esc(jobState(job))}</p>
      <div class="employer-stats"><span>${esc(text("views"))}: ${Number(job.views) || 0}</span><span>${esc(text("contactTaps"))}: ${Number(job.contact_taps) || 0}</span></div>
      <div class="employer-actions">
        <button type="button" data-employer-action="edit" data-ad-id="${esc(job.id)}">${esc(text("editAd"))}</button>
        ${job.hidden ? "" : `<button type="button" data-employer-action="renew" data-ad-id="${esc(job.id)}">${esc(text("renew"))}</button>`}
        <button type="button" class="remove" data-employer-action="remove" data-ad-id="${esc(job.id)}">${esc(text("remove"))}</button>
      </div>
    </li>`).join("");
    root.innerHTML = `<div class="ok employer-panel">
      <h1>${esc(text("dashboardTitle"))}</h1>
      <h2>${esc(business.name)}</h2>
      <p>${esc(areaLabel(business.area))} · <span dir="ltr">${esc(formatInternationalPhone(business.whatsapp))}</span></p>
      <p>${esc(business.about)}</p>
      ${business.instagram ? `<p><a href="https://www.instagram.com/${encodeURIComponent(business.instagram)}/" rel="nofollow">@${esc(business.instagram)}</a></p>` : ""}
      <div class="employer-actions">
        <button type="button" class="primary" data-employer-action="post">${esc(text("postJob"))}</button>
        <a class="btn" href="/b/${encodeURIComponent(business.slug)}?lang=${encodeURIComponent(getLanguage())}">${esc(text("businessPage"))}</a>
        <button type="button" data-employer-action="edit">${esc(text("editProfile"))}</button>
        <button type="button" data-employer-action="worker-ads">${esc(text("workerAds"))}</button>
        <button type="button" data-employer-action="logout">${esc(text("logout"))}</button>
      </div>
      <h2>${esc(text("jobs"))}</h2>
      ${jobs.length ? `<ul class="ads">${jobs}</ul>` : `<p>${esc(text("noJobs"))}</p>`}
      <p class="err" role="status">${esc(model.notice)}</p>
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
    if (!dialog.open) dialog.showModal();
    try {
      await refresh();
      if (currentSequence !== flowSequence || !dialog.open) return;
      if (intent === "account" && model.authenticated) {
        dialog.close();
        await onAccountReady?.(model.business);
        return;
      }
      if (intent !== "manage" && model.business) {
        dialog.close();
        await onReady?.(intent);
      }
    } catch {
      model.authenticated = false;
      model.business = null;
      model.jobs = [];
      model.view = "login";
      model.notice = text("genericError");
      render();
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
  }

  async function submit(event) {
    event.preventDefault();
    const form = event.target;
    const values = Object.fromEntries(new FormData(form));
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
      } else close();
      return;
    }
    if (action === "close") {
      close();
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
