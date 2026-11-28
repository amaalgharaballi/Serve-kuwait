import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { AREAS } from "../public/config.js";
import { EMPLOYER_STRINGS } from "../public/employer-i18n.js";
import { STRINGS } from "../public/i18n.js";
import { languageNavigation, siteHeader } from "./ad-presentation.js";
import { normalizeInternationalPhone } from "../public/phone.js";
import { brandFontHead } from "../public/font-assets.js";

const COOKIE = "sk_employer_session";
const SESSION_DAYS = 30;
const OTP_MINUTES = 5;
const OTP_DIGITS = /^\d{6}$/;
const OBVIOUS_BOT = /bot|crawler|spider|slurp|headless|preview|facebookexternalhit|whatsapp|twitterbot|linkedinbot/i;
const publicBusinessFields = "id, phone, slug, name, area, about, instagram, plan, created_at, updated_at";

function secret() {
  return process.env.SESSION_SECRET || "";
}

function keyedHash(value, purpose) {
  const key = secret();
  if (!key) throw new Error("SESSION_SECRET is required for employer accounts.");
  return createHmac("sha256", key).update(`${purpose}:${value}`).digest("hex");
}

function isProduction() {
  return process.env.NODE_ENV === "production" ||
    process.env.REPLIT_DEPLOYMENT === "1" ||
    process.env.REPLIT_DEPLOYMENT === "true";
}

function hasWhatsAppToken() {
  return Boolean(String(process.env.WHATSAPP_TOKEN || "").trim());
}

function devFixedOtpEnabled() {
  if (isProduction() || hasWhatsAppToken()) return false;
  const setting = String(process.env.DEV_FIXED_OTP || "").trim().toLowerCase();
  return setting === "" || setting === "1" || setting === "true" || setting === "on";
}

function whatsappReady() {
  return hasWhatsAppToken() && Boolean(String(process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim());
}

function loginAvailable() {
  return Boolean(secret()) && (whatsappReady() || (!isProduction() && !hasWhatsAppToken()));
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

function normalizePhone(value) {
  return normalizeInternationalPhone(value);
}

function phoneAliases(phone) {
  return /^965\d{8}$/.test(phone) ? [phone, `+${phone}`] : [phone];
}

function getClientIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const remote = String(req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
  return forwarded || remote || "unknown";
}

function readCookie(req) {
  const cookies = String(req.headers.cookie || "").split(";");
  for (const item of cookies) {
    const separator = item.indexOf("=");
    if (separator < 0) continue;
    if (item.slice(0, separator).trim() === COOKIE) return item.slice(separator + 1).trim();
  }
  return "";
}

function safeEqualHex(left, right) {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host.toLowerCase() === String(req.headers.host || "").toLowerCase();
  } catch {
    return false;
  }
}

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...headers
  });
  res.end(JSON.stringify(body));
}

function sendHtml(res, status, body, language = "en") {
  if (!/<html\b/i.test(body)) {
    body = `<!doctype html><html lang="${language}" dir="${["ar", "ur"].includes(language) ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${brandFontHead(language)}</head><body><main class="wrap"><p>${body}</p></main></body></html>`;
  }
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "public, max-age=0, must-revalidate",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin"
  });
  res.end(body);
}

function localeFor(value) {
  return Object.hasOwn(EMPLOYER_STRINGS, value) ? value : "en";
}

function localizedPageText(lang, key) {
  return EMPLOYER_STRINGS[lang]?.[key] || EMPLOYER_STRINGS.en[key] || key;
}

function makeSlug(name) {
  const parts = String(name).normalize("NFKD").replace(/\p{M}/gu, "")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  const base = Array.from(parts).slice(0, 48).join("").replace(/-+$/g, "") || "business";
  return `${base}-${randomUUID().slice(0, 8)}`;
}

function businessForClient(row) {
  if (!row) return null;
  const phone = normalizePhone(row.phone) || row.phone;
  return {
    id: row.id,
    phone,
    whatsapp: phone,
    slug: row.slug,
    name: row.name,
    area: row.area,
    about: row.about,
    instagram: row.instagram,
    plan: row.plan,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function apiFailure(res, error) {
  if (error.status) return sendJson(res, error.status, { error: error.message, ...error.details });
  console.error("Employer request failed", error.code || error.name || "error");
  return sendJson(res, 500, { error: "server_error" });
}

export function createEmployerService(pool) {
  async function resolveSession(req) {
    const token = readCookie(req);
    if (!token || !secret()) return null;
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
    const tokenHash = keyedHash(token, "session");
    const result = await pool.query(
      `select s.phone as session_phone, b.${publicBusinessFields.replaceAll(", ", ", b.")}
       from employer_sessions s left join businesses b on b.phone = s.phone
       where s.token_hash = $1 and s.expires_at > now()`,
      [tokenHash]
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      phone: normalizePhone(row.session_phone) || row.session_phone,
      business: row.id ? businessForClient(row) : null
    };
  }

  async function postAuthenticationTemplate(phone, code) {
    const graphVersion = process.env.GRAPH_VERSION || "v27.0";
    const templateName = process.env.WHATSAPP_OTP_TEMPLATE || "serve_login";
    const templateLanguage = process.env.WHATSAPP_OTP_LANG || "en";
    let response;
    try {
      response = await fetch(
        `https://graph.facebook.com/${graphVersion}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
        {
          method: "POST",
          signal: AbortSignal.timeout(10_000),
          headers: {
            authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
            "content-type": "application/json"
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: phone,
            type: "template",
            template: {
              name: templateName,
              language: { code: templateLanguage },
              components: [
                { type: "body", parameters: [{ type: "text", text: code }] },
                {
                  type: "button",
                  sub_type: "url",
                  index: "0",
                  parameters: [{ type: "text", text: code }]
                }
              ]
            }
          })
        }
      );
    } catch {
      return false;
    }
    if (!response.ok) {
      console.error("Employer OTP delivery failed with status", response.status);
      return false;
    }
    return true;
  }

  async function createOtp(req, res, body) {
    const phone = normalizePhone(body.phone);
    if (!phone) return sendJson(res, 400, { error: "phone_invalid", field: "phone" });
    if (!secret()) return sendJson(res, 503, { error: "login_coming_soon" });
    if ((isProduction() || hasWhatsAppToken()) && !whatsappReady()) {
      return sendJson(res, 503, { error: "login_coming_soon" });
    }

    const phoneHash = keyedHash(phone, "otp-phone");
    const phoneValues = phoneAliases(phone);
    const phoneHashes = [
      phoneHash,
      ...phoneValues.slice(1).map(alias => keyedHash(alias, "otp-phone"))
    ];
    const ipHash = keyedHash(getClientIp(req), "otp-ip");
    const challengeId = randomUUID();
    let code = "000000";
    if (!devFixedOtpEnabled()) {
      do {
        code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      } while (code === "000000");
    }
    const codeHash = keyedHash(`${phone}:${challengeId}:${code}`, "otp-code");
    const client = await pool.connect();
    let retryAfterSeconds = 0;

    try {
      await client.query("begin");
      const locks = [`ip:${ipHash}`, `phone:${phoneHash}`].sort();
      for (const lock of locks) {
        await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [lock]);
      }
      const limits = await client.query(
        `select
          count(*) filter (where phone_hash = any($1::text[]) and created_at > now() - interval '60 seconds')::int as phone_minute_count,
          min(created_at) filter (where phone_hash = any($1::text[]) and created_at > now() - interval '60 seconds') as phone_minute_oldest,
          count(*) filter (where phone_hash = any($1::text[]) and created_at > now() - interval '1 hour')::int as phone_hour_count,
          min(created_at) filter (where phone_hash = any($1::text[]) and created_at > now() - interval '1 hour') as phone_hour_oldest,
          count(*) filter (where ip_hash = $2 and created_at > now() - interval '1 hour')::int as ip_hour_count,
          min(created_at) filter (where ip_hash = $2 and created_at > now() - interval '1 hour') as ip_hour_oldest
         from employer_otp_send_events
         where (phone_hash = any($1::text[]) and created_at > now() - interval '1 hour')
            or (ip_hash = $2 and created_at > now() - interval '1 hour')`,
        [phoneHashes, ipHash]
      );
      const row = limits.rows[0];
      const now = Date.now();
      const delays = [];
      if (row.phone_minute_count >= 1) delays.push(Date.parse(row.phone_minute_oldest) + 60_000 - now);
      if (row.phone_hour_count >= 5) delays.push(Date.parse(row.phone_hour_oldest) + 3_600_000 - now);
      if (row.ip_hour_count >= 20) delays.push(Date.parse(row.ip_hour_oldest) + 3_600_000 - now);
      retryAfterSeconds = Math.max(0, ...delays.map(ms => Math.ceil(ms / 1000)));
      if (retryAfterSeconds > 0) {
        await client.query("rollback");
        return sendJson(res, 429, { error: "rate_limited", field: "phone", retryAfterSeconds });
      }

      await client.query(
        "update employer_otp_challenges set consumed_at = now() where phone = any($1::text[]) and consumed_at is null",
        [phoneValues]
      );
      await client.query(
        `insert into employer_otp_send_events (phone_hash, ip_hash) values ($1, $2)`,
        [phoneHash, ipHash]
      );
      await client.query(
        `insert into employer_otp_challenges (id, phone, code_hash, expires_at)
         values ($1, $2, $3, now() + interval '5 minutes')`,
        [challengeId, phone, codeHash]
      );
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    if (whatsappReady()) {
      if (!(await postAuthenticationTemplate(phone, code))) {
        await pool.query(
          "update employer_otp_challenges set consumed_at = now() where id = $1 and consumed_at is null",
          [challengeId]
        );
        return sendJson(res, 503, { error: "otp_delivery_failed", field: "phone" });
      }
    } else if (!devFixedOtpEnabled()) {
      console.log(`Development employer login OTP: ${code}`);
    }

    return sendJson(res, 200, { sent: true });
  }

  async function verifyOtp(req, res, body) {
    const phone = normalizePhone(body.phone);
    const code = String(body.code || "");
    if (!phone) return sendJson(res, 400, { error: "phone_invalid", field: "phone" });
    if (!OTP_DIGITS.test(code)) return sendJson(res, 400, { error: "otp_invalid", field: "code" });
    if (!secret()) return sendJson(res, 503, { error: "login_coming_soon" });
    if (code === "000000" && !devFixedOtpEnabled()) {
      return sendJson(res, 400, { error: "otp_invalid", field: "code" });
    }

    const client = await pool.connect();
    const phoneHash = keyedHash(phone, "otp-phone");
    let sessionToken = "";
    let attemptsRemaining = 5;
    let expired = false;
    let invalid = false;
    try {
      await client.query("begin");
      await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`phone:${phoneHash}`]);
      const result = await client.query(
        `select id, phone, code_hash, attempts, expires_at, consumed_at
         from employer_otp_challenges where phone = any($1::text[])
         order by created_at desc limit 1 for update`,
        [phoneAliases(phone)]
      );
      const challenge = result.rows[0];
      if (!challenge || challenge.consumed_at || new Date(challenge.expires_at) <= new Date()) {
        expired = true;
        if (challenge && !challenge.consumed_at) {
          await client.query("update employer_otp_challenges set consumed_at = now() where id = $1", [challenge.id]);
        }
        await client.query("commit");
      } else {
        const suppliedHash = keyedHash(`${challenge.phone}:${challenge.id}:${code}`, "otp-code");
        if (!safeEqualHex(challenge.code_hash, suppliedHash)) {
          const attempts = Number(challenge.attempts) + 1;
          attemptsRemaining = Math.max(0, 5 - attempts);
          await client.query(
            `update employer_otp_challenges
             set attempts = $2, consumed_at = case when $2 >= 5 then now() else null end
             where id = $1`,
            [challenge.id, attempts]
          );
          invalid = true;
          await client.query("commit");
        } else {
          await client.query(
            "update employer_otp_challenges set consumed_at = now() where id = $1",
            [challenge.id]
          );
          sessionToken = randomBytes(32).toString("base64url");
          await client.query(
            `insert into employer_sessions (token_hash, phone, expires_at)
             values ($1, $2, now() + interval '30 days')`,
            [keyedHash(sessionToken, "session"), phone]
          );
          await client.query("commit");
        }
      }
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    if (expired) return sendJson(res, 410, { error: "otp_expired", field: "code" });
    if (invalid) return sendJson(res, 400, { error: "otp_invalid", field: "code", attemptsRemaining });
    const cookie = `${COOKIE}=${sessionToken}; Max-Age=${SESSION_DAYS * 24 * 60 * 60}; Path=/; HttpOnly; Secure; SameSite=Lax`;
    const session = await resolveSession({ ...req, headers: { ...req.headers, cookie } });
    return sendJson(res, 200, {
      authenticated: true,
      business: session?.business || null
    }, { "set-cookie": cookie });
  }

  function validateBusiness(input) {
    const name = String(input.name || "").trim();
    const area = String(input.area || "").trim();
    const about = String(input.about || "").trim();
    let instagram = String(input.instagram || "").trim().replace(/^@/, "");
    if (!instagram) instagram = null;
    if (name.length < 2 || name.length > 80) {
      return { error: "business_invalid", field: "name" };
    }
    if (!AREAS.includes(area)) return { error: "business_invalid", field: "area" };
    if (about.length < 2 || about.length > 180) {
      return { error: "business_invalid", field: "about" };
    }
    if (instagram && !/^[A-Za-z0-9._]{1,30}$/.test(instagram)) {
      return { error: "business_invalid", field: "instagram" };
    }
    return { business: { name, area, about, instagram } };
  }

  async function saveBusiness(req, res, body) {
    const session = await resolveSession(req);
    if (!session) return sendJson(res, 401, { error: "employer_login_required" });
    const validated = validateBusiness(body);
    if (validated.error) return sendJson(res, 400, validated);
    const business = validated.business;
    const slug = makeSlug(business.name);
    const result = await pool.query(
      `insert into businesses (phone, slug, name, area, about, instagram)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (phone) do update set
         name = excluded.name, area = excluded.area, about = excluded.about,
         instagram = excluded.instagram, updated_at = now()
       returning ${publicBusinessFields}`,
      [session.phone, slug, business.name, business.area, business.about, business.instagram]
    );
    return sendJson(res, 200, { business: businessForClient(result.rows[0]) });
  }

  async function listEmployerAds(req, res) {
    const session = await resolveSession(req);
    if (!session) return sendJson(res, 401, { error: "employer_login_required" });
    if (!session.business) return sendJson(res, 409, { error: "business_profile_required" });
    const result = await pool.query(
      `select a.id, a.kind, a.lang, a.category, a.created_at, a.expires_at, a.job_title,
        a.title, a.area, a.salary, a.benefits, a.can_transfer, a.residency_title,
        a.description, a.poster_name, a.age, a.hidden,
        coalesce(s.views, 0)::int as views, coalesce(s.contact_taps, 0)::int as contact_taps
       from ads a left join ad_stats s on s.ad_id = a.id
       where a.business_id = $1 and a.kind = 'hiring'
       order by a.created_at desc`,
      [session.business.id]
    );
    return sendJson(res, 200, { ads: result.rows });
  }

  async function listAccountAds(req, res) {
    const session = await resolveSession(req);
    if (!session) return sendJson(res, 401, { error: "login_required" });
    const result = await pool.query(
      `select id, kind, lang, category, job_title, title, area, salary, benefits,
        can_transfer, residency_title, description, poster_name, age, hidden,
        created_at, expires_at
       from ads where kind = 'seeking' and business_id is null and whatsapp = $1
       order by created_at desc`,
      [session.phone]
    );
    return sendJson(res, 200, { ads: result.rows });
  }

  async function getOwnedAd(req, res, adId) {
    const session = await resolveSession(req);
    if (!session) return sendJson(res, 401, { error: "login_required" });
    const result = await pool.query(
      `select id, kind, lang, category, job_title, title, area, salary, benefits,
        can_transfer, residency_title, description, poster_name, age, hidden,
        created_at, expires_at
       from ads where id = $1 and
       ((kind = 'seeking' and business_id is null and whatsapp = $2)
         or (kind = 'hiring' and business_id = $3))`,
      [adId, session.phone, session.business?.id || null]
    );
    if (!result.rowCount) return sendJson(res, 404, { error: "not_found" });
    return sendJson(res, 200, { ad: result.rows[0] });
  }

  async function modifyOwnedAd(req, res, adId, action) {
    const session = await resolveSession(req);
    if (!session) return sendJson(res, 401, { error: "login_required" });
    const ownerSql = `((kind = 'seeking' and business_id is null and whatsapp = $2)
      or (kind = 'hiring' and business_id = $3))`;
    if (action === "renew") {
      const result = await pool.query(
        `update ads set expires_at = now() + interval '30 days'
         where id = $1 and ${ownerSql} and hidden = false
         returning id, expires_at`,
        [adId, session.phone, session.business?.id || null]
      );
      return result.rowCount
        ? sendJson(res, 200, { renewed: true, expiresAt: result.rows[0].expires_at })
        : sendJson(res, 404, { error: "not_found" });
    }
    if (action === "remove") {
      const result = await pool.query(
        `delete from ads where id = $1 and ${ownerSql} returning id`,
        [adId, session.phone, session.business?.id || null]
      );
      return sendJson(res, 200, { removed: result.rowCount > 0 });
    }
    return sendJson(res, 404, { error: "not_found" });
  }

  async function handleApi(req, res, url, readJson) {
    const accountPath = url.pathname.startsWith("/api/account/");
    const employerPath = url.pathname.startsWith("/api/employer/");
    if (!accountPath && !employerPath) return false;
    if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && !sameOrigin(req)) {
      sendJson(res, 403, { error: "origin_not_allowed" });
      return true;
    }

    try {
      if (req.method === "GET" && url.pathname === "/api/account/me") {
        const session = await resolveSession(req);
        sendJson(res, 200, {
          authenticated: Boolean(session),
          loginAvailable: loginAvailable(),
          devFixedOtp: devFixedOtpEnabled(),
          phone: session?.phone || "",
          business: session?.business || null
        });
        return true;
      }
      if (req.method === "POST" && url.pathname === "/api/account/otp/request") {
        await createOtp(req, res, await readJson(req));
        return true;
      }
      if (req.method === "POST" && url.pathname === "/api/account/otp/verify") {
        await verifyOtp(req, res, await readJson(req));
        return true;
      }
      if (req.method === "POST" && url.pathname === "/api/account/logout") {
        const token = readCookie(req);
        if (token && secret()) {
          await pool.query("delete from employer_sessions where token_hash = $1", [keyedHash(token, "session")]);
        }
        sendJson(res, 200, { loggedOut: true }, {
          "set-cookie": `${COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`
        });
        return true;
      }
      if (req.method === "GET" && url.pathname === "/api/account/business") {
        const session = await resolveSession(req);
        if (!session) sendJson(res, 401, { error: "employer_login_required" });
        else sendJson(res, 200, { business: session.business });
        return true;
      }
      if (req.method === "PUT" && url.pathname === "/api/account/business") {
        await saveBusiness(req, res, await readJson(req));
        return true;
      }
      if (req.method === "GET" && url.pathname === "/api/employer/ads") {
        await listEmployerAds(req, res);
        return true;
      }
      if (req.method === "GET" && url.pathname === "/api/account/ads") {
        await listAccountAds(req, res);
        return true;
      }
      const ownedAd = url.pathname.match(/^\/api\/account\/ads\/([0-9a-f-]{36})$/i);
      if (ownedAd && req.method === "GET") {
        await getOwnedAd(req, res, ownedAd[1]);
        return true;
      }
      const accountAdAction = url.pathname.match(/^\/api\/account\/ads\/([0-9a-f-]{36})\/(renew|remove)$/i);
      if (accountAdAction && ["POST", "DELETE"].includes(req.method)) {
        await modifyOwnedAd(req, res, accountAdAction[1], accountAdAction[2].toLowerCase());
        return true;
      }
      const adAction = url.pathname.match(/^\/api\/employer\/ads\/([0-9a-f-]{36})\/(renew|remove)$/i);
      if (adAction && ["POST", "DELETE"].includes(req.method)) {
        await modifyOwnedAd(req, res, adAction[1], adAction[2].toLowerCase());
        return true;
      }
      sendJson(res, 404, { error: "not_found" });
      return true;
    } catch (error) {
      apiFailure(res, error);
      return true;
    }
  }

  async function getPublicBusiness(slug) {
    const result = await pool.query(
      `select b.id, b.slug, b.name, b.area, b.about, b.instagram
       from businesses b where b.slug = $1`,
      [slug]
    );
    return result.rows[0] || null;
  }

  async function renderBusinessPage(res, slug, url, siteUrl) {
    const lang = localeFor(url.searchParams.get("lang"));
    let decodedSlug;
    try { decodedSlug = decodeURIComponent(slug); } catch { return sendHtml(res, 404, "Not found", lang); }
    if (!/^[\p{L}\p{N}-]{1,64}$/u.test(decodedSlug)) return sendHtml(res, 404, "Not found", lang);
    const business = await getPublicBusiness(decodedSlug);
    if (!business) return sendHtml(res, 404, "Not found", lang);
    const text = (key, vars = {}) => localizedPageText(lang, key)
      .replace(/\{(\w+)\}/g, (match, name) => vars[name] ?? match);
    const jobs = await pool.query(
      `select id, job_title, title, area, salary, benefits, description, created_at
       from ads where business_id = $1 and kind = 'hiring' and hidden = false
         and expires_at > now()
       order by created_at desc`,
      [business.id]
    );
    const canonical = `${siteUrl}/b/${encodeURIComponent(business.slug)}`;
    const cards = jobs.rows.map(job => {
      const detailUrl = `/a/${job.id}?lang=${lang}`;
      const jobTitle = STRINGS[lang]?.jobs?.[job.job_title] || job.job_title;
      const jobArea = STRINGS[lang]?.areas?.[job.area] || job.area;
      const salary = job.salary ? STRINGS[lang]?.payMonth?.replace("{n}", job.salary) || `KD ${job.salary} / month` : "";
      const message = (STRINGS[lang]?.waMsgHiring || STRINGS.en.waMsgHiring)
        .replace("{title}", jobTitle);
      const contactUrl = `/contact/${job.id}?text=${encodeURIComponent(message)}`;
      const chips = [salary ? `<span class="listing-chip salary">${escapeHtml(salary)}</span>` : "", ...(job.benefits || []).map(benefit => `<span class="listing-chip">${escapeHtml(STRINGS[lang]?.benefits?.[benefit] || benefit)}</span>`)].join("");
      return `<li class="business-job"><h3><a href="${escapeHtml(detailUrl)}">${escapeHtml(jobTitle)}</a></h3><p class="muted">${escapeHtml(jobArea)}</p>${chips ? `<div class="listing-chips">${chips}</div>` : ""}<p class="job-excerpt" dir="auto">${escapeHtml(job.description)}</p><div class="acts"><a class="text-button" href="${escapeHtml(detailUrl)}">${escapeHtml(STRINGS[lang].viewAd)}</a><a class="text-button" href="${escapeHtml(contactUrl)}">${escapeHtml(text("contactBusiness"))}</a></div></li>`;
    }).join("");
    const instagram = business.instagram
      ? `<p><a rel="nofollow me" href="https://www.instagram.com/${encodeURIComponent(business.instagram)}/">@${escapeHtml(business.instagram)}</a></p>`
      : "";
    const direction = lang === "ar" || lang === "ur" ? "rtl" : "ltr";
    const title = `${business.name} · Serve Kuwait`;
    const body = `<!doctype html><html lang="${lang}" dir="${direction}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><meta name="description" content="${escapeHtml(business.about)}"><link rel="canonical" href="${escapeHtml(canonical)}"><meta property="og:title" content="${escapeHtml(title)}"><meta property="og:description" content="${escapeHtml(business.about)}"><meta property="og:url" content="${escapeHtml(canonical)}"><meta property="og:type" content="profile">${brandFontHead(lang)}</head><body>${siteHeader(lang)}<main class="wrap business-page">${languageNavigation(`/b/${encodeURIComponent(business.slug)}`, lang)}<section class="public-business-summary"><h1 dir="auto">${escapeHtml(business.name)}</h1><p class="muted">${escapeHtml(STRINGS[lang]?.areas?.[business.area] || business.area)}</p><p class="business-about" dir="auto">${escapeHtml(business.about)}</p>${instagram}</section><section class="public-business-jobs" aria-labelledby="publicJobsTitle"><h2 id="publicJobsTitle">${escapeHtml(text("publicJobs"))}</h2><ul class="public-jobs">${cards || `<li class="empty">${escapeHtml(text("noPublicJobs"))}</li>`}</ul></section></main><footer><div class="wrap"><p class="trust">${escapeHtml(STRINGS[lang]?.footer || STRINGS.en.footer)}</p></div></footer></body></html>`;
    return sendHtml(res, 200, body);
  }

  async function renderAdBusinessLink(businessId) {
    if (!businessId) return null;
    const result = await pool.query("select slug, name from businesses where id = $1", [businessId]);
    return result.rows[0] || null;
  }

  async function recordView(adId, userAgent) {
    if (OBVIOUS_BOT.test(String(userAgent || ""))) return;
    await pool.query(
      `insert into ad_stats (ad_id, views) values ($1, 1)
       on conflict (ad_id) do update set views = ad_stats.views + 1, updated_at = now()`,
      [adId]
    );
  }

  async function contactRedirect(req, res, adId, message, userAgent) {
    if (!/^[0-9a-f-]{36}$/i.test(adId)) return sendJson(res, 404, { error: "not_found" });
    const result = await pool.query(
      `select kind, whatsapp from ads where id = $1
       and hidden = false and expires_at > now()
       and ((kind = 'hiring' and business_id is not null) or (kind = 'seeking' and business_id is null))`,
      [adId]
    );
    const ad = result.rows[0];
    if (!ad) return sendJson(res, 404, { error: "not_found" });
    if (ad.kind === "seeking") {
      const session = await resolveSession(req);
      if (!session?.business) {
        res.writeHead(303, {
          location: `/?contact=${encodeURIComponent(adId)}`,
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff"
        });
        return res.end();
      }
    }
    if (!OBVIOUS_BOT.test(String(userAgent || ""))) {
      await pool.query(
        `insert into ad_stats (ad_id, contact_taps) values ($1, 1)
         on conflict (ad_id) do update set contact_taps = ad_stats.contact_taps + 1, updated_at = now()`,
        [adId]
      );
    }
    const text = String(message || "Hi, I saw your job ad on Serve Kuwait. I'm interested.").slice(0, 500);
    res.writeHead(302, {
      location: `https://wa.me/${ad.whatsapp}?text=${encodeURIComponent(text)}`,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff"
    });
    res.end();
  }

  async function listBusinessSlugs() {
    const result = await pool.query(
      `select distinct b.slug, b.created_at from businesses b
       join ads a on a.business_id = b.id
       where a.kind = 'hiring' and a.hidden = false and a.expires_at > now()
       order by b.created_at desc limit 5000`
    );
    return result.rows;
  }

  return {
    handleApi,
    resolveSession,
    renderBusinessPage,
    renderAdBusinessLink,
    recordView,
    contactRedirect,
    listBusinessSlugs,
    loginAvailable
  };
}
