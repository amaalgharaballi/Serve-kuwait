import { EMPLOYER_STRINGS } from "./employer-i18n.js?v=employer-accounts-3";

export function createEmployerUi({ root, api, getLanguage, areaOptions, areaLabel, onPostJob, onHeaderChange }) {
  const model = {
    authenticated: false,
    business: null,
    jobs: [],
    loginAvailable: true,
    phone: "",
    view: "login",
    notice: ""
  };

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

  function renderHeader() {
    const button = document.getElementById("employerBtn");
    if (button) button.textContent = model.authenticated ? text("myBusiness") : text("employerLogin");
    onHeaderChange?.();
  }

  function renderLogin() {
    if (!model.loginAvailable) {
      root.innerHTML = `<div class="ok employer-panel"><h1>${esc(text("loginTitle"))}</h1><p>${esc(text("comingSoon"))}</p></div>`;
      return;
    }
    root.innerHTML = `<form data-employer-form="phone" class="employer-panel">
      <h1>${esc(text("loginTitle"))}</h1>
      <p class="sub">${esc(text("loginIntro"))}</p>
      <label>${esc(text("phone"))}<input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+96550000000" pattern="\\+965[0-9]{8}" value="${esc(model.phone)}" required></label>
      <p class="err" role="alert">${esc(model.notice)}</p>
      <div class="acts"><button class="primary" type="submit">${esc(text("sendCode"))}</button></div>
    </form>`;
  }

  function renderCode() {
    root.innerHTML = `<form data-employer-form="code" class="employer-panel">
      <h1>${esc(text("loginTitle"))}</h1>
      <p class="sub">${esc(text("codeSent"))}</p>
      <label>${esc(text("code"))}<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
      <p class="err" role="alert">${esc(model.notice)}</p>
      <div class="acts"><button class="primary" type="submit">${esc(text("verifyCode"))}</button><button type="button" data-employer-action="back">${esc(text("back"))}</button></div>
    </form>`;
  }

  function renderProfile() {
    const business = model.business || {};
    const options = areaOptions().map(area =>
      `<option value="${esc(area)}"${business.area === area ? " selected" : ""}>${esc(areaLabel(area))}</option>`
    ).join("");
    root.innerHTML = `<form data-employer-form="profile" class="employer-panel">
      <h1>${esc(text("profileTitle"))}</h1>
      <p class="sub">${esc(text("profileIntro"))}</p>
      <label>${esc(text("businessName"))}<input name="name" maxlength="80" value="${esc(business.name || "")}" required></label>
      <label>${esc(text("area"))}<select name="area" required><option value="">${esc(text("area"))}</option>${options}</select></label>
      <label>${esc(text("about"))}<textarea name="about" maxlength="180" required>${esc(business.about || "")}</textarea></label>
      <label>${esc(text("instagram"))}<input name="instagram" maxlength="31" autocomplete="off" value="${esc(business.instagram ? `@${business.instagram}` : "")}"></label>
      <p class="small" dir="ltr">+965 ${esc(model.phone.slice(4))}</p>
      <p class="err" role="alert">${esc(model.notice)}</p>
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
      <h3><a href="/a/${encodeURIComponent(job.id)}">${esc(job.job_title)}</a></h3>
      <p>${esc(job.area)} · ${esc(jobState(job))}</p>
      <div class="employer-stats"><span>${esc(text("views"))}: ${Number(job.views) || 0}</span><span>${esc(text("contactTaps"))}: ${Number(job.contact_taps) || 0}</span></div>
      <div class="employer-actions">
        ${job.hidden ? "" : `<button type="button" data-employer-action="renew" data-ad-id="${esc(job.id)}">${esc(text("renew"))}</button>`}
        <button type="button" class="remove" data-employer-action="remove" data-ad-id="${esc(job.id)}">${esc(text("remove"))}</button>
      </div>
    </li>`).join("");
    root.innerHTML = `<div class="ok employer-panel">
      <h1>${esc(text("dashboardTitle"))}</h1>
      <h2>${esc(business.name)}</h2>
      <p>${esc(business.area)} · <span dir="ltr">+965 ${esc(business.whatsapp)}</span></p>
      <p>${esc(business.about)}</p>
      ${business.instagram ? `<p><a href="https://www.instagram.com/${encodeURIComponent(business.instagram)}/" rel="nofollow">@${esc(business.instagram)}</a></p>` : ""}
      <div class="employer-actions">
        <button type="button" class="primary" data-employer-action="post">${esc(text("postJob"))}</button>
        <a class="btn" href="/b/${encodeURIComponent(business.slug)}?lang=${encodeURIComponent(getLanguage())}">${esc(text("businessPage"))}</a>
        <button type="button" data-employer-action="edit">${esc(text("editProfile"))}</button>
        <button type="button" data-employer-action="logout">${esc(text("logout"))}</button>
      </div>
      <h2>${esc(text("jobs"))}</h2>
      ${jobs ? `<ul class="ads">${jobs}</ul>` : `<p>${esc(text("noJobs"))}</p>`}
      <p class="err" role="status">${esc(model.notice)}</p>
    </div>`;
  }

  function render() {
    if (model.view === "code") renderCode();
    else if (model.view === "profile") renderProfile();
    else if (model.view === "dashboard") renderDashboard();
    else renderLogin();
    renderHeader();
  }

  async function refresh() {
    const data = await api("/api/employer/me");
    model.authenticated = Boolean(data.authenticated);
    model.loginAvailable = data.loginAvailable !== false;
    model.business = data.business || null;
    model.phone = data.phone || model.business?.phone || model.phone;
    if (!model.authenticated) model.view = "login";
    else if (!model.business) model.view = "profile";
    else {
      model.view = "dashboard";
      await loadJobs();
    }
    model.notice = "";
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

  async function open() {
    model.notice = "";
    try {
      await refresh();
    } catch {
      model.view = "login";
      model.notice = text("genericError");
      render();
    }
  }

  async function submit(event) {
    event.preventDefault();
    const form = event.target;
    const values = Object.fromEntries(new FormData(form));
    const submitButton = form.querySelector('[type="submit"]');
    if (submitButton) submitButton.disabled = true;
    model.notice = "";

    try {
      if (form.dataset.employerForm === "phone") {
        model.phone = String(values.phone || "").trim();
        await api("/api/employer/otp/request", "POST", { phone: model.phone });
        model.view = "code";
        model.notice = "";
      } else if (form.dataset.employerForm === "code") {
        const result = await api("/api/employer/otp/verify", "POST", {
          phone: model.phone,
          code: String(values.code || "").trim()
        });
        model.authenticated = true;
        model.business = result.business || null;
        model.view = model.business ? "dashboard" : "profile";
        if (model.business) await loadJobs();
      } else if (form.dataset.employerForm === "profile") {
        const result = await api("/api/employer/business", "PUT", {
          name: values.name,
          area: values.area,
          about: values.about,
          instagram: values.instagram
        });
        model.business = result.business;
        model.view = "dashboard";
        model.notice = text("profileSaved");
        await loadJobs();
      }
    } catch (error) {
      if (error.message === "login_coming_soon") model.notice = text("comingSoon");
      else if (error.message === "phone_invalid") model.notice = text("phoneInvalid");
      else if (error.message === "rate_limited") {
        model.notice = text("rateLimited", { wait: formatWait(error.details?.retryAfterSeconds) });
      } else if (error.message === "otp_invalid") {
        model.notice = text("codeInvalid") + (Number.isFinite(error.details?.attemptsRemaining)
          ? ` ${text("attemptsLeft", { n: error.details.attemptsRemaining })}` : "");
      } else if (error.message === "otp_expired") model.notice = text("codeExpired");
      else if (error.message === "otp_delivery_failed") model.notice = text("deliveryFailed");
      else if (error.message === "business_invalid") model.notice = text("profileInvalid");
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
      model.view = model.authenticated ? (model.business ? "dashboard" : "profile") : "login";
      model.notice = "";
      render();
      return;
    }
    if (action === "edit") {
      model.view = "profile";
      model.notice = "";
      render();
      return;
    }
    if (action === "post") {
      if (!model.business) {
        model.view = "profile";
        model.notice = text("profileRequired");
        render();
      } else onPostJob();
      return;
    }
    if (action === "logout") {
      try { await api("/api/employer/logout", "POST", {}); } catch {}
      model.authenticated = false;
      model.business = null;
      model.jobs = [];
      model.phone = "";
      model.view = "login";
      model.notice = "";
      render();
      return;
    }
    const adId = button.dataset.adId;
    if (!adId) return;
    if (action === "remove" && !window.confirm(text("removeConfirm"))) return;
    button.disabled = true;
    try {
      await api(`/api/employer/ads/${encodeURIComponent(adId)}/${action}`, action === "remove" ? "DELETE" : "POST", {});
      await loadJobs();
      model.notice = "";
    } catch {
      model.notice = text("genericError");
    }
    render();
  }

  root.addEventListener("submit", submit);
  root.addEventListener("click", click);

  return {
    open,
    render,
    refresh,
    get business() { return model.business; },
    get authenticated() { return model.authenticated; }
  };
}
