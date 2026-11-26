// Serve Kuwait — page logic. Settings live in config.js, text in i18n.js.
import { CATEGORIES, TRANSFER, BENEFITS, AREAS, LANGS, FEE_PATTERN, OUT_OF_SCOPE } from "./config.js";
import { STRINGS } from "./i18n.js";
import { createEmployerUi } from "./employer.js?v=worker-contact-samples-2";
import {
  composeInternationalPhone,
  formatInternationalPhone,
  initializePhoneControl,
  isValidInternationalPhone,
  splitInternationalPhone,
  whatsappDestination
} from "./phone.js?v=worker-contact-samples-2";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } },
                set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

const state = { loaded: false, lang: "en", kind: "hiring", formKind: "seeking", cat: "", q: "", open: null, pendingContactId: null, ads: [], reported: new Set(), armed: null, lastAd: null, verification: { requireVerification: false, verificationReady: false, whatsappNumber: "" } };
async function api(path, method = "GET", body) {
  const response = await fetch(path, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  let data = null;
  try { data = await response.json(); } catch {}
  if (!response.ok) throw Object.assign(new Error(data?.error || String(response.status)), { status: response.status, details: data });
  return data;
}

// Ads posted from this browser: { [id]: deleteToken }. Lets the poster remove their own ad.
const mine = {
  all() { try { return JSON.parse(store.get("sk-mine") || "{}"); } catch { return {}; } },
  get(id) { return this.all()[id]; },
  set(id, token) { const m = this.all(); m[id] = token; store.set("sk-mine", JSON.stringify(m)); },
  drop(id) { const m = this.all(); delete m[id]; store.set("sk-mine", JSON.stringify(m)); }
};
const baseUrl = () => location.href.split("#")[0];
function note(msg) { $("notice").textContent = msg || ""; $("notice").hidden = !msg; }

// ---------- language ----------
const langInfo = () => LANGS.find(l => l.code === state.lang) || LANGS[0];
const t = (key, vars) => String(STRINGS[state.lang]?.[key] ?? STRINGS.en[key] ?? key)
  .replace(/\{(\w+)\}/g, (m, k) => vars?.[k] ?? m);
const catLabel = k => STRINGS[state.lang]?.cats?.[k] ?? STRINGS.en.cats[k] ?? k;
const areaLabel = k => STRINGS[state.lang]?.areas?.[k] ?? k;
const jobLabel = k => STRINGS[state.lang]?.jobs?.[k] ?? k;
const sub = (group, k) => STRINGS[state.lang]?.[group]?.[k] ?? STRINGS.en[group]?.[k] ?? k;
const CAT_KEYS = CATEGORIES.map(c => c.key);
const titlesOf = key => CATEGORIES.find(c => c.key === key)?.titles ?? [];
const benefitsText = list => (list || []).map(b => sub("benefits", b)).join(t("listSep"));
const employerUi = createEmployerUi({
  root: $("employerContent"),
  dialog: $("employerDialog"),
  dialogTitle: $("employerDialogTitle"),
  api,
  getLanguage: () => state.lang,
  areaOptions: () => AREAS,
  areaLabel,
  jobLabel,
  onPostJob: () => show("post"),
  onReady: enterWorkerView,
  onClose: (intent, business) => { if (intent === "worker" && !business) enterFindJob(); },
  onLogout: enterFindJob
});

function pickLang() {
  const codes = LANGS.map(l => l.code);
  let fromUrl = null;
  try { fromUrl = new URLSearchParams(location.search).get("lang"); } catch {}
  if (codes.includes(fromUrl)) return fromUrl;
  const saved = store.get("sk-lang");
  if (codes.includes(saved)) return saved;
  for (const n of navigator.languages || [navigator.language || "en"]) {
    const c = n.toLowerCase().split("-")[0];
    if (c === "fil") return "tl";
    if (codes.includes(c)) return c;
  }
  return "en";
}

function ago(d) {
  const h = (Date.now() - new Date(d)) / 36e5;
  if (h < 1) return t("now");
  try {
    if (h < 24) return new Intl.RelativeTimeFormat(langInfo().locale, { numeric: "always", style: "narrow" }).format(-Math.floor(h), "hour");
    return new Date(d).toLocaleDateString(langInfo().locale, { day: "numeric", month: "short" });
  } catch { return new Date(d).toISOString().slice(5, 10); }
}

// Hindi and Urdu need extra script fonts; fetch them only when those languages are used.
const EXTRA_FONTS = { ur: "Noto+Sans+Arabic:wght@400;500;600" };
function ensureFont(code) {
  const fam = EXTRA_FONTS[code]; if (!fam || document.getElementById("font-" + code)) return;
  const l = document.createElement("link"); l.id = "font-" + code; l.rel = "stylesheet";
  l.href = `https://fonts.googleapis.com/css2?family=${fam}&display=swap`; document.head.appendChild(l);
}

function applyLang() {
  const L = langInfo();
  ensureFont(L.code);
  document.documentElement.lang = L.code;
  document.documentElement.dir = L.dir;
  $("lang").value = L.code;
  $("lang").setAttribute("aria-label", t("language"));
  $("closeEmployerDialog").setAttribute("aria-label", employerUi.text("close"));
  document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });
  $("wmA").textContent = t("brandA"); $("wmB").textContent = t("brandB");
  $("roleJob").textContent = t("roleJob");
  $("roleWorker").textContent = t("roleWorker");
  $("q").placeholder = t("search"); $("q").setAttribute("aria-label", t("search"));
  $("clear").textContent = t("clear");
  $("demoNote").textContent = t("demo");
  $("rules").innerHTML = t("rules").split("\n").map(r => `<li>${esc(r)}</li>`).join("");
  const f = $("form").elements;
  const keep = { cat: f.category.value, job: f.job_title.value, area: f.area.value,
    ben: BENEFITS.filter(b => f["b_" + b]?.checked), tr: f.can_transfer?.value || "" };
  fillSelect(f.category, CAT_KEYS, catLabel, null); f.category.value = keep.cat;
  fillJobs(keep.cat); f.job_title.value = keep.job;
  fillSelect(f.area, AREAS, areaLabel, null); f.area.value = keep.area;
  $("benefitBoxes").innerHTML = BENEFITS.map(b => `<label><input type="checkbox" name="b_${b}"${keep.ben.includes(b) ? " checked" : ""}><span class="cap">${esc(sub("benefits", b))}</span></label>`).join("");
  $("transferRadios").innerHTML = TRANSFER.map(v => `<label><input type="radio" name="can_transfer" value="${v}"${keep.tr === v ? " checked" : ""}>${esc(sub("transfer", v))}</label>`).join("");
  renderSide(); renderForm(); render(); employerUi.render();
}

function fillJobs(cat) {
  const sel = $("form").elements.job_title, other = cat === "other";
  $("jobSelRow").hidden = other; $("jobOtherRow").hidden = !other;
  $("form").elements.job_other.placeholder = t("fJobOtherPh");
  if (other) { sel.innerHTML = ""; sel.disabled = true; return; }
  if (!cat) { sel.innerHTML = `<option value="" disabled selected>${esc(t("choose"))}</option>`; sel.disabled = true; return; }
  fillSelect(sel, titlesOf(cat), jobLabel, null); sel.disabled = false;
}

function fillSelect(sel, keys, label, allText) {
  sel.innerHTML = (allText !== null ? `<option value="">${esc(allText)}</option>` : `<option value="" disabled selected>${esc(t("choose"))}</option>`) +
    keys.map(k => `<option value="${esc(k)}">${esc(label(k))}</option>`).join("");
}

// ---------- browse ----------
function renderSide() {
  const hiring = state.kind === "hiring";
  $("roleJob").setAttribute("aria-pressed", hiring);
  $("roleWorker").setAttribute("aria-pressed", !hiring);
  $("intro").textContent = t(hiring ? "introJob" : "introWorker");
  // On the jobs side you post yourself as available; on the workers side you post a job opening.
  state.formKind = hiring ? "seeking" : "hiring";
  $("postBtn").textContent = t(hiring ? "postSeeking" : "postHiring");
  $("postBtn").classList.toggle("outline", hiring); // job seekers: the jobs come first
  $("myBusinessBtn").hidden = hiring || !employerUi.business;
  $("myBusinessBtn").textContent = employerUi.text("myBusiness");
  fillSelect($("catFilter"), CAT_KEYS, catLabel, t("allTypes"));
  $("catFilter").value = state.cat;
  $("catFilter").setAttribute("aria-label", t("fCategory"));
  $("catFilter").classList.toggle("on", !!state.cat);
}

function visible() {
  const q = state.q.trim().toLowerCase();
  return state.ads.filter(a => a.kind === state.kind && (!state.cat || a.category === state.cat) &&
    (!q || [a.title, a.job_title, jobLabel(a.job_title), a.residency_title, a.description, a.poster_name, a.area, areaLabel(a.area), catLabel(a.category)].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

// Each listing has its own server-rendered page for social previews and search indexing.
const adUrl = id => /^[0-9a-f-]{36}$/i.test(String(id)) || /^sample-(?:job|worker)-\d{2}$/.test(String(id))
  ? `${location.origin}/a/${encodeURIComponent(id)}`
  : baseUrl() + "#ad-" + id;

function render() {
  if (!state.loaded) { $("count").textContent = t("loading"); $("list").innerHTML = `<li class="loading" aria-busy="true"></li>`; return; }
  const rows = visible();
  $("count").textContent = t("count", { n: rows.length });
  $("list").innerHTML = rows.length ? rows.map(a => {
    const open = state.open === a.id;
    const hiring = a.kind === "hiring";
    const sample = a.is_sample === true;
    const job = jobLabel(a.job_title);
    const msg = hiring ? t("waMsgHiring", { title: job }) : t("waMsgSeeking", { name: a.poster_name, cat: job });
    const share = t("shareMsg", { title: job, area: areaLabel(a.area), url: adUrl(a.id) });
    const ben = hiring && a.benefits?.length ? t("benefitsPlus", { list: benefitsText(a.benefits) }) : "";
    const pay = `<span class="payblock">${a.salary ? `<span>${esc(t("pay", { n: a.salary }))}</span>` : ""}${ben ? `<span class="ben ben-pay">${esc(ben)}</span>` : ""}</span>`;
    const xfer = !hiring && a.can_transfer ? `<span class="xfer xfer-${esc(a.can_transfer)}">${esc(sub("transferBadge", a.can_transfer))}</span>` : "";
    const phoneFact = a.whatsapp
      ? `<span class="num" dir="ltr">${esc(sample ? t("sampleNumber", { number: a.whatsapp }) : formatInternationalPhone(a.whatsapp))}</span>`
      : "";
    const contactAction = !hiring && !a.whatsapp
      ? `<button class="btn" type="button" data-contact-login="${esc(a.id)}">${esc(t("loginToContact"))}</button>`
      : sample
        ? `<span class="btn sample-only" aria-disabled="true">${esc(t("sampleOnly"))}</span>`
        : hiring
          ? `<a class="btn wa" href="https://wa.me/${esc(a.whatsapp)}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">${esc(t("waHiring"))}</a>`
          : `<a class="btn wa" href="/contact/${encodeURIComponent(a.id)}?text=${encodeURIComponent(msg)}">${esc(t("waSeeking"))}</a>`;
    return `<li class="ad ${hiring ? "ad-hiring" : "ad-seeking"}" id="ad-${esc(a.id)}">
      <button class="head" data-id="${esc(a.id)}" aria-expanded="${open}">
        <span class="date">${esc(ago(a.created_at))}</span>
        <span class="main"><span class="kind ${hiring ? "k-hiring" : "k-seeking"}">${esc(t(hiring ? "badgeHiring" : "badgeSeeking"))}</span>${sample ? ` <span class="sample-badge">${esc(t("sampleBadge"))}</span>` : ""} <span class="title" dir="auto">${esc(job)}</span> <span class="l2"><span class="meta area">${esc(areaLabel(a.area))}</span> <span class="tag">${esc(catLabel(a.category))}</span>${xfer ? " " + xfer : ""}${ben ? `<span class="ben ben-line">${esc(ben)}</span>` : ""}</span></span>
        <span class="pay">${pay}</span>
      </button>
      ${open ? `<div class="detail">
        <p dir="auto">${esc(a.description)}</p>
        <div class="facts"><span dir="auto">${esc(a.poster_name)}</span>${a.age ? ` · ${esc(t("ageFact", { n: a.age }))}` : ""} · ${esc(areaLabel(a.area))}${a.salary ? ` · <span class="iso">${esc(t("payMonth", { n: a.salary }))}${ben ? " " + esc(ben) : ""}</span>` : ben ? ` · ${esc(ben)}` : ""}${a.residency_title ? ` · ${esc(t("residencyFact", { t: a.residency_title }))}` : ""}${phoneFact ? ` · ${phoneFact}` : ""}</div>
        <div class="acts">
          ${contactAction}
          <a class="btn" href="https://wa.me/?text=${encodeURIComponent(share)}" target="_blank" rel="noopener">${esc(t("share"))}</a>
          ${sample ? "" : mine.get(a.id) ? `<button class="btn remove${state.armed === a.id ? " armed" : ""}" data-remove="${esc(a.id)}">${esc(t(state.armed === a.id ? "removeAgain" : "removeAd"))}</button>`
            : `<button class="link" data-report="${esc(a.id)}"${state.reported.has(String(a.id)) ? " disabled" : ""}>${esc(t(state.reported.has(String(a.id)) ? "reported" : "report"))}</button>`}
        </div>
      </div>` : ""}
    </li>`;
  }).join("") : `<li class="empty">${esc(t("noMatch"))}</li>`;
}

async function load() {
  try {
    const [ads, config] = await Promise.all([api("/api/ads"), api("/api/config")]);
    state.ads = ads;
    state.verification = config;
    state.loaded = true;
    $("demoNote").hidden = !ads.some(ad => ad.is_sample === true);
    render(); openFromHash();
  } catch {
    state.loaded = true; state.ads = [];
    $("count").textContent = t("loadErr"); $("list").innerHTML = "";
    note(t("loadErr"));
  }
}

function openFromHash() {
  const r = location.hash.match(/^#remove-([0-9a-f-]{36})\.([0-9a-f-]{36})$/i);
  if (r) mine.set(r[1], r[2]);   // private removal link: remember it, then open the ad with its Remove button
  const m = r ? [null, r[1]] : location.hash.match(/^#ad-(.+)$/); if (!m) return;
  const ad = state.ads.find(a => String(a.id) === m[1]);
  if (!ad) { note(t("adGone")); return; }
  state.kind = ad.kind; state.open = ad.id; renderSide(); render();
  document.getElementById("ad-" + ad.id)?.scrollIntoView({ block: "center" });
}

// ---------- post ----------
function renderForm() {
  const h = state.formKind === "hiring";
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
  $("areaField").hidden = useBusiness;
  $("posterField").hidden = useBusiness;
  $("whatsappField").hidden = useBusiness;
  $("workerPhoneControl").querySelector("[data-phone-number]").required = !useBusiness;
  const summary = $("hiringBusinessSummary");
  summary.hidden = !useBusiness;
  if (useBusiness) {
    const phone = splitInternationalPhone(business.whatsapp);
    summary.innerHTML = `<strong>${esc(business.name)}</strong><br>${esc(areaLabel(business.area))}<div class="phone-control phone-control-static" dir="ltr"><span class="phone-code">${phone ? `${phone.country.flag} +${phone.dialCode}` : ""}</span><span class="phone-national" dir="ltr">${esc(phone?.nationalNumber || formatInternationalPhone(business.whatsapp))}</span></div>`;
  }
}

function show(view) {
  $("browse").hidden = view !== "browse"; $("post").hidden = view !== "post"; $("hero").hidden = view !== "browse";
  stopPolling();
  if (view === "post") { renderForm(); $("form").hidden = false; $("done").hidden = true; $("verify").hidden = true; $("err").textContent = ""; }
  note("");
  window.scrollTo(0, 0);
}

async function submit(e) {
  e.preventDefault();
  const f = new FormData(e.target), err = $("err"), h = state.formKind === "hiring";
  const salary = f.get(h ? "salary_h" : "salary_s");
  const ad = {
    kind: state.formKind, lang: state.lang,
    category: f.get("category"), job_title: f.get("category") === "other" ? (f.get("job_other") || "").trim() : f.get("job_title"), area: h && employerUi.business ? employerUi.business.area : f.get("area"),
    salary: salary ? Math.round(+salary) : null,
    benefits: h ? BENEFITS.filter(b => f.get("b_" + b)) : [],
    can_transfer: h ? null : f.get("can_transfer"),
    residency_title: h ? null : ((f.get("residency_title") || "").trim() || null),
    description: (f.get("description") || "").trim(), poster_name: h && employerUi.business ? employerUi.business.name : (f.get("poster_name") || "").trim(),
    whatsapp: h && employerUi.business
      ? employerUi.business.whatsapp
      : composeInternationalPhone(f.get("phone_country"), f.get("whatsapp")),
    age: h ? null : parseInt(f.get("age"), 10)
  };
  const jobOk = ad.category === "other" ? ad.job_title.length >= 2 : titlesOf(ad.category).includes(ad.job_title);
  if (ad.category === "other" && OUT_OF_SCOPE.test(ad.job_title)) return (err.textContent = t("eScope"));
  if (ad.category === "other" && /\d{4,}/.test(ad.job_title)) return (err.textContent = t("eId"));
  if (!ad.category || !jobOk || !ad.area || ad.description.length < 10 || ad.poster_name.length < 2) return (err.textContent = t("eMissing"));
  if (!h && !TRANSFER.includes(ad.can_transfer)) return (err.textContent = t("eTransfer"));
  if (/\d{4,}/.test(ad.residency_title || "") || /\d{12}/.test(ad.description)) return (err.textContent = t("eId"));
  if (!h && !(ad.age >= 18 && ad.age <= 75)) return (err.textContent = t("eAge"));
  if (!(h && employerUi.business) && !isValidInternationalPhone(ad.whatsapp)) return (err.textContent = t("ePhone"));
  if (h ? !(f.get("isBusiness") && f.get("noFees")) : !f.get("inKuwait")) return (err.textContent = t("eChecks"));
  if (FEE_PATTERN.test(ad.description)) return (err.textContent = t("eFees"));
  const btn = $("submitBtn"); btn.disabled = true;
  let result;
  try {
    result = await api("/api/ads", "POST", {
      ...ad,
       is_business: h ? true : !!f.get("isBusiness"),
      no_fees: !!f.get("noFees"),
      in_kuwait: !!f.get("inKuwait")
    });
  } catch (error) {
    if (error.message === "employer_login_required" || error.message === "business_profile_required") {
      await openEmployer("worker");
      return;
    }
    const messages = {
      rate_limit: "eLimit", fee_mention: "eFees", id_number: "eId",
      out_of_scope: "eScope", verification_unavailable: "verifySetup",
      eMissing: "eMissing", ePhone: "ePhone", eAge: "eAge",
      eTransfer: "eTransfer", eId: "eId", eFees: "eFees",
      eScope: "eScope", eChecks: "eChecks"
    };
    return (err.textContent = t(messages[error.message] || "eGeneric"));
  } finally {
    btn.disabled = false;
  }
  try {
    mine.set(result.id, result.deleteToken);
    state.lastAd = { id: result.id, kind: ad.kind, whatsapp: ad.whatsapp, title: jobLabel(ad.job_title), token: result.deleteToken };
    e.target.reset(); fillJobs(""); $("form").hidden = true;
    if (result.status === "pending") showVerify(result.verificationCode); else await showDone();
  } catch {
    err.textContent = t("eGeneric");
  }
}

// ---------- WhatsApp verification ----------
let pollTimer = null;
function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

function showVerify(code) {
  const a = state.lastAd, phone = formatInternationalPhone(a.whatsapp);
  $("verify").hidden = false; $("done").hidden = true; window.scrollTo(0, 0);
  $("verifyText").textContent = t("verifyText", { phone });
  $("verifyExpire").textContent = t("verifyExpire", { phone });
  const ready = state.verification.verificationReady;
  $("verifyBtn").hidden = !ready; $("verifyWaiting").hidden = !ready;
  if (!ready) $("verifyText").textContent = t("verifySetup");
  $("verifyBtn").href = `https://wa.me/${whatsappDestination(state.verification.whatsappNumber)}?text=${encodeURIComponent(t("verifyMsg", { code }))}`;
  $("demoVerify").hidden = true;
  stopPolling();
  const started = Date.now();
  pollTimer = setInterval(async () => {
    if (Date.now() - started > 30 * 60 * 1000) return stopPolling();
    try {
      const result = await api(`/api/ads/${a.id}/status`, "POST", { token: a.token });
      if (result.status === "live") { stopPolling(); await showDone(); }
      if (result.status === "gone") stopPolling();
    } catch {}
  }, 4000);
}

async function showDone() {
  const a = state.lastAd;
  await load();
  const link = `${baseUrl()}#remove-${a.id}.${a.token}`;
  $("removeUrl").value = link;
  $("sendToMe").href = `https://wa.me/${a.whatsapp}?text=${encodeURIComponent(t("selfMsg", { title: a.title, url: link }))}`;
  $("copyLink").textContent = t("copyLink");
  $("verify").hidden = true; $("done").hidden = false; window.scrollTo(0, 0);
}

async function enterWorkerView(intent = "worker") {
  const contactId = intent === "contact" ? state.pendingContactId : null;
  state.pendingContactId = null;
  state.kind = "seeking";
  state.cat = "";
  state.q = "";
  state.open = contactId;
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
  $("q").value = "";
  renderSide();
  render();
  await load();
}

async function enterFindJob() {
  state.kind = "hiring";
  state.cat = "";
  state.q = "";
  state.open = null;
  state.pendingContactId = null;
  state.ads = state.ads.filter(ad => ad.kind === "hiring");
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

async function removeAd(id) {
  if (state.armed !== id) { state.armed = id; render(); return; }   // first tap arms, second tap removes
  state.armed = null;
  const token = mine.get(id);
  try {
    const result = await api(`/api/ads/${id}/remove`, "POST", { token });
    if (!result.removed) { mine.drop(id); note(t("adGone")); await load(); return; }
  } catch { note(t("eRemove")); render(); return; }
  mine.drop(id);
  state.ads = state.ads.filter(a => String(a.id) !== String(id)); state.open = null;
  try { history.replaceState(null, "", location.pathname + location.search); } catch {}
  note(t("removed")); render();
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
  state.kind = "hiring"; state.open = null; renderSide(); render();
});
$("catFilter").addEventListener("change", e => { state.cat = e.target.value; state.open = null; renderSide(); render(); });
$("q").addEventListener("input", e => { state.q = e.target.value; render(); });
$("clear").addEventListener("click", () => { state.cat = state.q = ""; $("q").value = ""; renderSide(); render(); });
$("list").addEventListener("click", e => {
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
      const message = t("waMsgHiring", { title: jobLabel(ad.job_title) });
      contact.href = `/contact/${encodeURIComponent(ad.id)}?text=${encodeURIComponent(message)}`;
      return;
    }
  }
  const r = e.target.closest("[data-report]"); if (r) return report(r.dataset.report);
  const x = e.target.closest("[data-remove]"); if (x) return removeAd(state.ads.find(a => String(a.id) === x.dataset.remove)?.id);
  const h = e.target.closest("[data-id]"); if (!h) return;
  const id = h.dataset.id; state.armed = null;
  state.open = String(state.open) === id ? null : state.ads.find(a => String(a.id) === id)?.id ?? null;
  try { history.replaceState(null, "", state.open ? "#ad-" + state.open : location.pathname + location.search); } catch {}
  render();
});
$("postBtn").addEventListener("click", () => {
  if (state.formKind === "hiring" && (!employerUi.authenticated || !employerUi.business)) return openEmployer("worker");
  show("post");
});
$("myBusinessBtn").addEventListener("click", () => openEmployer("manage"));
$("closeEmployerDialog").addEventListener("click", () => employerUi.close());
$("cancel").addEventListener("click", () => show("browse"));
$("back").addEventListener("click", () => { show("browse"); renderSide(); render(); });
$("viewAd").addEventListener("click", () => {
  const a = state.lastAd; show("browse"); if (!a) return;
  state.kind = a.kind; state.cat = ""; state.q = ""; $("q").value = ""; state.open = a.id;
  renderSide(); render(); document.getElementById("ad-" + a.id)?.scrollIntoView({ block: "center" });
});
$("copyLink").addEventListener("click", async () => {
  const i = $("removeUrl");
  try { await navigator.clipboard.writeText(i.value); } catch { i.select(); try { document.execCommand("copy"); } catch {} }
  $("copyLink").textContent = t("copied");
});
$("home").addEventListener("click", e => { e.preventDefault(); enterFindJob(); });
$("form").addEventListener("submit", submit);
$("form").elements.category.addEventListener("change", e => fillJobs(e.target.value));
$("demoVerify").addEventListener("click", () => showDone());
window.addEventListener("hashchange", openFromHash);

// ---------- start ----------
async function startApp() {
  state.lang = pickLang();
  const contactId = new URLSearchParams(location.search).get("contact");
  if (/^(?:[0-9a-f-]{36}|sample-worker-\d{2})$/i.test(contactId || "")) {
    state.kind = "seeking";
    state.open = contactId;
    state.pendingContactId = contactId;
  }
  applyLang();
  initializePhoneControl($("workerPhoneControl"));
  await employerUi.refresh().catch(() => {});
  await load();
  if (state.pendingContactId) await openEmployer("contact");
}

startApp();
