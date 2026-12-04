import { randomUUID } from "node:crypto";
import { AREAS, normalizeLanguage } from "../public/config.js";
import { EMPLOYER_STRINGS } from "../public/employer-i18n.js";
import { STRINGS } from "../public/i18n.js";
import { localizedAdTitle, localizedAdNote } from "../public/ad-labels.js";
import { normalizeInternationalPhone } from "../public/phone.js";
import { createAccountService, isAdmin, methodAvailable } from "./accounts.js";
import { detailPage, escapeHtml } from "./ad-presentation.js";
import { errorPage } from "./public-pages.js";
import { ticketTop } from "../public/brand.js";
import { customTitleExpression } from "./ad-columns.js";

const OBVIOUS_BOT = /bot|crawler|spider|slurp|headless|preview|facebookexternalhit|whatsapp|twitterbot|linkedinbot/i;
const fields = "id, phone, slug, name, area, about, instagram, plan, created_at, updated_at";
const localeFor = normalizeLanguage;

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}
async function sendPage(res, page) {
  res.writeHead(page.status, Object.fromEntries(page.headers));
  res.end(await page.text());
}
function makeSlug(name) {
  const base = String(name).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  return `${Array.from(base).slice(0, 48).join("").replace(/-+$/g, "") || "business"}-${randomUUID().slice(0, 8)}`;
}
function businessForClient(row, account) {
  if (!row) return null;
  return { ...row, whatsapp: row.phone, whatsapp_verified: row.phone === account.phone };
}

export function createEmployerService(pool) {
  const accounts = createAccountService(pool, {
    async getBusiness(account) {
      const result = await pool.query(`select ${fields} from businesses where account_id=$1`, [account.id]);
      return businessForClient(result.rows[0], account);
    }
  });
  const resolveSession = accounts.resolveSession;

  async function saveBusiness(req, res, input) {
    const session = await resolveSession(req);
    if (!session) return sendJson(res, 401, { error: "employer_login_required" });
    const name = String(input.name || "").trim(), area = String(input.area || "").trim();
    const about = String(input.about || "").trim();
    const instagram = String(input.instagram || "").trim().replace(/^@/, "") || null;
    const phone = normalizeInternationalPhone(input.whatsapp || input.phone || session.business?.whatsapp || session.phone);
    const invalid = name.length < 2 || name.length > 80 ? "name" : !AREAS.includes(area) ? "area"
      : about.length < 2 || about.length > 180 ? "about"
      : instagram && !/^[A-Za-z0-9._]{1,30}$/.test(instagram) ? "instagram" : !phone ? "whatsapp" : "";
    if (invalid) return sendJson(res, 400, { error: invalid === "whatsapp" ? "phone_invalid" : "business_invalid", field: invalid });
    if (await accounts.blocked(session, phone)) return sendJson(res, 403, { error: "posting_blocked" });
    const result = await pool.query(
      `insert into businesses(account_id,phone,slug,name,area,about,instagram)
       values($1,$2,$3,$4,$5,$6,$7)
       on conflict(account_id) do update set phone=excluded.phone,name=excluded.name,area=excluded.area,
       about=excluded.about,instagram=excluded.instagram,updated_at=now() returning ${fields}`,
      [session.id, phone, makeSlug(name), name, area, about, instagram]
    );
    return sendJson(res, 200, { business: businessForClient(result.rows[0], session) });
  }

  async function listAds(req, res, kind) {
    const session = await resolveSession(req);
    if (!session) return sendJson(res, 401, { error: "login_required" });
    if (kind === "hiring" && !session.business) return sendJson(res, 409, { error: "business_profile_required" });
    const result = await pool.query(
      `select a.id,a.kind,a.lang,a.category,a.created_at,a.expires_at,a.job_title,${customTitleExpression("a")} as job_title_custom,a.title,a.area,a.salary,
        a.benefits,a.can_transfer,a.residency_title,a.description,a.poster_name,a.age,a.hidden,
          a.experience_band,a.languages_spoken,a.title_en,a.title_ar,a.note_en,a.note_ar,a.whatsapp_opt_in,a.whatsapp_opt_in_at,
        a.whatsapp,a.whatsapp_verified,coalesce(s.views,0)::int as views,coalesce(s.contact_taps,0)::int as contact_taps
       from ads a left join ad_stats s on s.ad_id=a.id where a.account_id=$1 and a.kind=$2
       order by a.created_at desc`, [session.id, kind]
    );
    return sendJson(res, 200, { ads: result.rows });
  }

  async function getOwnedAd(req, res, adId) {
    const session = await resolveSession(req);
    if (!session) return sendJson(res, 401, { error: "login_required" });
    const result = await pool.query(
      `select id,kind,lang,category,job_title,${customTitleExpression()} as job_title_custom,title,area,salary,benefits,can_transfer,residency_title,
         description,poster_name,age,experience_band,languages_spoken,hidden,created_at,expires_at,whatsapp,whatsapp_verified,title_en,title_ar,note_en,note_ar,whatsapp_opt_in,whatsapp_opt_in_at
       from ads where id=$1 and account_id=$2`, [adId, session.id]
    );
    return result.rowCount ? sendJson(res, 200, { ad: result.rows[0] }) : sendJson(res, 404, { error: "not_found" });
  }

  async function modifyOwnedAd(req, res, adId, action) {
    const session = await resolveSession(req);
    if (!session) return sendJson(res, 401, { error: "login_required" });
    if (action === "renew") {
      const ad = await pool.query("select whatsapp from ads where id=$1 and account_id=$2", [adId, session.id]);
      if (!ad.rowCount) return sendJson(res, 404, { error: "not_found" });
      if (await accounts.blocked(session, ad.rows[0].whatsapp)) return sendJson(res, 403, { error: "posting_blocked" });
      const result = await pool.query(
        `update ads set expires_at=now()+interval '30 days' where id=$1 and account_id=$2 and hidden=false
         returning id,expires_at`, [adId, session.id]
      );
      return result.rowCount
        ? sendJson(res, 200, { renewed: true, expiresAt: result.rows[0].expires_at })
        : sendJson(res, 404, { error: "not_found" });
    }
    const result = await pool.query("delete from ads where id=$1 and account_id=$2 returning id", [adId, session.id]);
    return sendJson(res, 200, { removed: result.rowCount > 0 });
  }

  async function handleApi(req, res, url, readJson) {
    try {
      if (await accounts.handleApi(req, res, url, readJson, sendJson)) return true;
      if (!url.pathname.startsWith("/api/account/") && !url.pathname.startsWith("/api/employer/")) return false;
      if (req.method === "GET" && url.pathname === "/api/account/business") {
        const session = await resolveSession(req);
        sendJson(res, session ? 200 : 401, session ? { business: session.business } : { error: "employer_login_required" });
      } else if (req.method === "PUT" && url.pathname === "/api/account/business") {
        await saveBusiness(req, res, await readJson(req));
      } else if (req.method === "GET" && url.pathname === "/api/employer/ads") {
        await listAds(req, res, "hiring");
      } else if (req.method === "GET" && url.pathname === "/api/account/ads") {
        await listAds(req, res, "seeking");
      } else {
        const owned = url.pathname.match(/^\/api\/account\/ads\/([0-9a-f-]{36})$/i);
        const action = url.pathname.match(/^\/api\/(?:account|employer)\/ads\/([0-9a-f-]{36})\/(renew|remove)$/i);
        if (owned && req.method === "GET") await getOwnedAd(req, res, owned[1]);
        else if (action && ((action[2] === "renew" && req.method === "POST") ||
          (action[2] === "remove" && req.method === "DELETE"))) await modifyOwnedAd(req, res, action[1], action[2]);
        else sendJson(res, 404, { error: "not_found" });
      }
      return true;
    } catch (error) {
      console.error("Account request failed", error.code || error.name);
      sendJson(res, error.status || 500, { error: error.status ? error.message : "server_error" });
      return true;
    }
  }

  async function renderBusinessPage(res, slug, url, siteUrl, nonce = "") {
    const lang = localeFor(url.searchParams.get("lang"));
    let decoded;
    try { decoded = decodeURIComponent(slug); } catch { return sendPage(res, errorPage(404, lang)); }
    if (!/^[\p{L}\p{N}-]{1,64}$/u.test(decoded)) return sendPage(res, errorPage(404, lang));
    const result = await pool.query("select id,slug,name,area,about,instagram from businesses where slug=$1", [decoded]);
    const business = result.rows[0];
    if (!business) return sendPage(res, errorPage(404, lang));
    const strings = STRINGS[lang] || STRINGS.en, text = EMPLOYER_STRINGS[lang] || EMPLOYER_STRINGS.en;
    const jobs = await pool.query(
      `select id,category,job_title,${customTitleExpression()} as job_title_custom,title,area,salary,benefits,description,created_at,title_en,title_ar,note_en,note_ar from ads
       where business_id=$1 and kind='hiring' and hidden=false and expires_at>now() order by created_at desc`, [business.id]
    );
    const cards = jobs.rows.map(job => {
      job = { ...job, description: localizedAdNote(job, lang) };
      const title = localizedAdTitle(job, lang);
      const contact = `/contact/${job.id}?text=${encodeURIComponent(strings.waMsgHiring.replace("{title}", title))}`;
      const chips = (job.benefits || []).map(item => `<span class="listing-chip">${escapeHtml(strings.benefits[item] || item)}</span>`).join("");
      return `<li class="business-job ticket-card salary-ticket">${ticketTop(job, lang)}<div class="business-ticket-copy"><h3><a href="/a/${job.id}?lang=${lang}">${escapeHtml(title)}</a></h3><p class="muted">${escapeHtml(strings.areas[job.area] || job.area)}</p><div class="listing-chips">${chips}</div><p class="job-excerpt" dir="auto">${escapeHtml(job.description)}</p><div class="acts"><a class="text-button" href="/a/${job.id}?lang=${lang}">${escapeHtml(strings.viewAd)}</a><a class="text-button" href="${escapeHtml(contact)}">${escapeHtml(text.contactBusiness)}</a></div></div></li>`;
    }).join("");
    const body = `<section class="public-business-summary"><h1 dir="auto">${escapeHtml(business.name)}</h1><p class="muted">${escapeHtml(strings.areas[business.area] || business.area)}</p><p class="business-about" dir="auto">${escapeHtml(business.about)}</p>${business.instagram ? `<p><a rel="nofollow me" href="https://www.instagram.com/${encodeURIComponent(business.instagram)}/">@${escapeHtml(business.instagram)}</a></p>` : ""}</section><section class="public-business-jobs" aria-labelledby="publicJobsTitle"><h2 id="publicJobsTitle" class="bilingual-heading" aria-label="${escapeHtml(text.publicJobs)}"><span lang="en" dir="ltr">Jobs</span><span lang="ar" dir="rtl">وظائف</span></h2><ul class="public-jobs">${cards || `<li class="empty">${escapeHtml(text.noPublicJobs)}</li>`}</ul></section>`;
    return sendPage(res, detailPage({
      title: `${business.name} · Serve Kuwait`, description: business.about, url: `${siteUrl}/b/${encodeURIComponent(business.slug)}`,
      language: lang, body, index: true, pageClass: "business-page", ogType: "profile", nonce
    }));
  }

  async function renderAdBusinessLink(id) {
    const result = await pool.query("select slug,name from businesses where id=$1", [id]);
    return result.rows[0] || null;
  }
  async function recordView(id, agent) {
    if (OBVIOUS_BOT.test(String(agent || ""))) return;
    await pool.query("insert into ad_stats(ad_id,views) values($1,1) on conflict(ad_id) do update set views=ad_stats.views+1,updated_at=now()", [id]);
  }
  async function contactRedirect(req, res, id, message, agent) {
    const result = await pool.query("select kind,whatsapp from ads where id=$1 and hidden=false and expires_at>now()", [id]);
    const ad = result.rows[0];
    if (!ad) return sendPage(res, errorPage(404, "en"));
    if (ad.kind === "seeking" && !(await resolveSession(req))?.business) {
      res.writeHead(303, { location: `/?contact=${encodeURIComponent(id)}`, "cache-control": "no-store", "referrer-policy": "no-referrer" });
      return res.end();
    }
    if (!OBVIOUS_BOT.test(String(agent || ""))) {
      await pool.query("insert into ad_stats(ad_id,contact_taps) values($1,1) on conflict(ad_id) do update set contact_taps=ad_stats.contact_taps+1,updated_at=now()", [id]);
    }
    res.writeHead(302, {
      location: `https://wa.me/${ad.whatsapp}?text=${encodeURIComponent(String(message || "Hi, I saw your ad on Serve Kuwait.").slice(0, 500))}`,
      "cache-control": "no-store", "referrer-policy": "no-referrer"
    });
    res.end();
  }
  async function listBusinessSlugs() {
    const result = await pool.query("select slug,created_at from businesses order by created_at desc limit 5000");
    return result.rows;
  }
  return { handleApi, resolveSession, renderBusinessPage, renderAdBusinessLink, recordView, contactRedirect,
    listBusinessSlugs, loginAvailable: () => methodAvailable("email") || methodAvailable("phone"), blocked: accounts.blocked, isAdmin };
}
