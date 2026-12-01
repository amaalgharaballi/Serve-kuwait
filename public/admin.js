import { requestApi } from "./api.js?v=launch-2";
import { confirmAction } from "./confirmation.js?v=confirmations-2";
import { createEmployerUi } from "./employer.js?v=confirmations-2";
import { LANGS, AREAS, normalizeLanguage } from "./config.js?v=languages-1";
import { LAUNCH_STRINGS } from "./launch-i18n.js?v=launch-2";
import { ensureBrandFontPreloads } from "./font-assets.js?v=wave-single-1";
import { STRINGS } from "./i18n.js?v=calm-design-1";
import { normalizeInternationalPhone } from "./phone.js?v=launch-2";
import { bilingualHeadingContent } from "./brand.js?v=wave-single-1";

const $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const text = (key, vars = {}) => String(LAUNCH_STRINGS[lang]?.[key] ?? LAUNCH_STRINGS.en[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `{${k}}`);
let lang = "en", admin = false, signedIn = false, blocks = [];
const login = createEmployerUi({
  root:$("employerContent"),screenRoot:$("businessContent"),dialog:$("employerDialog"),
  dialogTitle:$("employerDialogTitle"),api:requestApi,getLanguage:()=>lang,areaOptions:()=>AREAS,
  areaLabel:value=>value,jobLabel:value=>value,onPostJob:()=>{},onReady:()=>{},onClose:()=>{},
  onLogout:()=>location.reload(),onEditAd:()=>{},onAccountReady:()=>refresh(),onAccountChange:()=>{},
  onWorkerAds:()=>{},onShowBusiness:()=>{},onBrowse:()=>{}
});

function renderDenied() {
  $("adminRoot").innerHTML = `<h1 data-admin-heading="adminTitle">${esc(text("adminTitle"))}</h1><p>${esc(text("accessDenied"))}</p><button id="adminLogin" class="primary" type="button">${esc(text("adminLogin"))}</button>`;
  bilingualizeAdmin();
  $("adminLogin").addEventListener("click",()=>login.open("account"));
}
function renderError() {
  $("adminRoot").innerHTML = `<h1 data-admin-heading="adminTitle">${esc(text("adminTitle"))}</h1><p>${esc(text("genericError"))}</p><button id="adminRetry" type="button">${esc(text("retry"))}</button>`;
  bilingualizeAdmin();
}
function bilingualizeAdmin() {
  const pairs = { adminTitle:["Moderation","إدارة المحتوى"], adminAds:["Reported ads","الإعلانات المبلغ عنها"], adminBlocks:["Blocked identities","الهويات المحظورة"] };
  $("adminRoot").querySelectorAll("[data-admin-heading]").forEach(node => {
    const key = node.dataset.adminHeading;
    if (!pairs[key]) return;
    const localized = node.textContent;
    node.innerHTML = bilingualHeadingContent(...pairs[key]) + (["en","ar"].includes(lang) ? "" : `<span class="heading-localized" lang="${esc(lang)}">${esc(localized)}</span>`);
  });
}
function adCard(ad) {
  return `<li><strong>${esc(ad.job_title || ad.title || "")}</strong><p>${esc(ad.description || "")}</p>
    <p>${esc(ad.business_name || "")} · ${esc(ad.area || "")} · ${esc(text("reportedCount",{n:ad.report_count || 0}))}${ad.hidden ? ` · ${esc(text("hidden"))}`:""}</p>
    <p>${esc(text("owner"))}: ${esc(ad.owner_email || ad.owner_phone || "")}</p>
    <div class="admin-row-actions">${ad.hidden?`<button data-ad-action="restore" data-id="${esc(ad.id)}">${esc(text("restore"))}</button>`:`<button data-ad-action="hide" data-id="${esc(ad.id)}">${esc(text("hide"))}</button>`}<button class="danger-button" data-ad-action="delete" data-id="${esc(ad.id)}">${esc(text("delete"))}</button></div></li>`;
}
function render(blocksData, adsData) {
  blocks = blocksData;
  $("adminRoot").innerHTML = `<h1 data-admin-heading="adminTitle">${esc(text("adminTitle"))}</h1><p>${esc(text("adminIntro"))}</p><p id="adminNotice" role="status"></p>
   <div class="admin-grid"><section class="admin-card"><h2 data-admin-heading="adminAds">${esc(text("adminAds"))}</h2><ul class="admin-list">${adsData.length?adsData.map(adCard).join(""):`<li>${esc(text("noReportedAds"))}</li>`}</ul></section>
   <section class="admin-card"><h2 data-admin-heading="adminBlocks">${esc(text("adminBlocks"))}</h2><form id="blockForm" novalidate><label>${esc(text("blockIdentity"))}<select name="type"><option value="phone">${esc(text("blockPhone"))}</option><option value="email">${esc(text("blockEmail"))}</option></select></label><label>${esc(text("blockValue"))}<input id="blockValue" name="value" required autocomplete="off" aria-describedby="blockError"></label><p id="blockError" class="field-error" role="alert" hidden></p><button class="primary" type="submit">${esc(text("blockIdentity"))}</button></form><ul class="admin-list">${blocksData.map(b=>`<li>${esc(text(b.kind==="phone"?"blockKindPhone":"blockKindEmail"))} · ${esc(b.label)}<div class="admin-row-actions"><button class="danger-button" data-unblock="${esc(b.id)}">${esc(text("delete"))}</button></div></li>`).join("") || `<li>${esc(text("noBlockedIdentities"))}</li>`}</ul></section></div>`;
  bilingualizeAdmin();
  $("blockForm").addEventListener("submit", blockSubmit);
  $("blockForm").elements.type.addEventListener("change",()=>{
    $("blockValue").removeAttribute("aria-invalid"); $("blockValue").closest("label").classList.remove("field-invalid");
    $("blockError").hidden=true; $("blockError").textContent="";
  });
}
async function load() {
  const [ads, blocked] = await Promise.all([requestApi("/api/admin/ads"),requestApi("/api/admin/blocks")]);
  render(blocked.blocks || [],ads.ads || []);
}
function status(message) { const node=$("adminNotice"); if(node) node.textContent=message; }
function confirmAdmin(kind, trigger) {
  const copy = lang === "ar" ? {
    hide: ["إخفاء الإعلان؟", "لن يظهر هذا الإعلان للزوار. يمكنك إظهاره مجدداً لاحقاً.", "إخفاء الإعلان"],
    delete: ["حذف الإعلان؟", "سيُحذف هذا الإعلان نهائياً. لا يمكن التراجع عن ذلك.", "حذف الإعلان"],
    unblock: ["إلغاء الحظر؟", "سيتمكن هذا الرقم أو البريد الإلكتروني من نشر الإعلانات مجدداً.", "إلغاء الحظر"],
    block: ["حظر النشر؟", "لن يتمكن هذا الرقم أو البريد الإلكتروني من نشر الإعلانات حتى يُلغى الحظر.", "حظر النشر"]
  } : {
    hide: ["Hide this ad?", "This ad will stop appearing publicly. You can restore it later.", "Hide ad"],
    delete: ["Remove this ad?", "This permanently removes the ad. This cannot be undone.", "Remove ad"],
    unblock: ["Unblock posting?", "This phone number or email will be able to post ads again.", "Unblock"],
    block: ["Block posting?", "This phone number or email will not be able to post until unblocked.", "Block posting"]
  };
  const [title,message,confirmLabel] = copy[kind];
  return confirmAction({title,message,confirmLabel,cancelLabel:lang==="ar"?"إلغاء":"Cancel",lang,trigger});
}
async function adminClick(event) {
  if(event.target.closest("#adminRetry")) { await refresh(); return; }
  const action=event.target.closest("[data-ad-action]");
  const unblock=event.target.closest("[data-unblock]");
  const button = action || unblock;
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    if(action) {
      const kind=action.dataset.adAction, id=encodeURIComponent(action.dataset.id);
      if(["hide","delete"].includes(kind)&&!await confirmAdmin(kind,action)) return;
      await requestApi(`/api/admin/ads/${id}`,kind==="delete"?"DELETE":"PATCH",kind==="delete"?undefined:{action:kind});
      await load(); status(text("success"));
    } else if(unblock) {
      if(!await confirmAdmin("unblock",unblock)) return;
      await requestApi(`/api/admin/blocks/${encodeURIComponent(unblock.dataset.unblock)}`,"DELETE");
      await load(); status(text("success"));
    }
  } catch { status(text("genericError")); }
  finally { if (button) button.disabled = false; }
}
async function blockSubmit(event) {
  event.preventDefault(); const form=event.currentTarget, values=Object.fromEntries(new FormData(form));
  const valueField=$("blockValue"), errorField=$("blockError");
  valueField.removeAttribute("aria-invalid"); valueField.closest("label").classList.remove("field-invalid");
  errorField.hidden=true; errorField.textContent="";
  const value=String(values.value||"").trim();
  if(!value || (values.type==="email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) ||
    (values.type==="phone" && !normalizeInternationalPhone(value))) {
    valueField.setAttribute("aria-invalid","true"); valueField.closest("label").classList.add("field-invalid");
    errorField.textContent=text(values.type==="email"?"adminEmailInvalid":"adminPhoneInvalid"); errorField.hidden=false; valueField.focus(); return;
  }
  const button = form.querySelector('[type="submit"]');
  if (button.disabled) return;
  button.disabled = true;
  try {
    if(!await confirmAdmin("block",button)) return;
    await requestApi("/api/admin/blocks","POST",values); await load(); status(text("success"));
  }
  catch (error) {
    if(["email_invalid","phone_invalid"].includes(error.message)) {
      valueField.setAttribute("aria-invalid","true"); valueField.closest("label").classList.add("field-invalid");
      errorField.textContent=text(error.message==="email_invalid"?"adminEmailInvalid":"adminPhoneInvalid");
      errorField.hidden=false; valueField.focus();
    } else status(text("genericError"));
  } finally { button.disabled = false; }
}
async function refresh() {
  try {
    const me=await requestApi("/api/account/me");
    signedIn=Boolean(me.authenticated);
    admin=Boolean(me.authenticated&&me.isAdmin);
    $("accountBtn").textContent=(STRINGS[lang]||STRINGS.en)[me.authenticated?"myAccount":"signIn"];
    $("adminLogout").textContent=text("adminLogout"); $("adminLogout").hidden=!admin;
    if(!me.authenticated) renderDenied();
    else if(!admin) { $("adminRoot").innerHTML=`<h1 data-admin-heading="adminTitle">${esc(text("adminTitle"))}</h1><p>${esc(text("accessDenied"))}</p>`; bilingualizeAdmin(); }
    else await load();
  } catch { renderError(); }
}
function setLanguage(code) {
  lang=code; document.documentElement.lang=code;
  document.documentElement.dir=["ar","ur"].includes(code)?"rtl":"ltr";
  ensureBrandFontPreloads(code);
  localStorage.setItem("sk-lang",code);
  setFooterWarning();
  refresh();
}
function setFooterWarning() {
  $("adminFooterWarning").textContent = ({en:"Never pay anyone to get a job.",ar:"لا تدفع لأي شخص للحصول على وظيفة.",ur:"نوکری حاصل کرنے کے لیے کسی کو رقم نہ دیں۔",tl:"Huwag magbayad kaninuman para makakuha ng trabaho."})[lang] || "Never pay anyone to get a job.";
}
$("lang").innerHTML=LANGS.map(item=>`<option value="${esc(item.code)}">${esc(item.name)}</option>`).join("");
const preferred=new URLSearchParams(location.search).get("lang")||localStorage.getItem("sk-lang")||"en";
lang=normalizeLanguage(preferred); $("lang").value=lang;
document.documentElement.lang=lang; document.documentElement.dir=["ar","ur"].includes(lang)?"rtl":"ltr";
ensureBrandFontPreloads(lang);
setFooterWarning();
$("lang").addEventListener("change",event=>setLanguage(event.target.value));
$("accountBtn").addEventListener("click",()=>signedIn?location.assign(`/?account=1&lang=${lang}`):login.open("account"));
$("adminLogout").addEventListener("click",async()=>{
  try { await requestApi("/api/account/logout","POST",{}); admin=false; await refresh(); }
  catch { const notice=$("adminNotice"); if(notice) notice.textContent=text("genericError"); }
});
$("closeEmployerDialog").addEventListener("click",()=>login.close());
$("adminRoot").addEventListener("click",adminClick);
refresh();
