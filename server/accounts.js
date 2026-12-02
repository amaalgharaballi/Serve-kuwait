import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { normalizeInternationalPhone } from "../public/phone.js";
import { hasResendApiKey, sendLoginEmail } from "./login-mail.js";
import { appendCookie, getClientIp, isProduction, issueCsrfToken, keyedHash, readCookie, safeEqual } from "./security.js";

const COOKIE = "sk_employer_session";
const PHONE = "phone";
// Archive only authentication/verification; WhatsApp ad contacts remain available.
export const whatsappLoginEnabled = String(process.env.WHATSAPP_LOGIN_ENABLED || "false").trim().toLowerCase() === "true";
export const normalizeEmail = value => {
  const email = String(value || "").trim().toLowerCase();
  return email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(email) &&
    email.split("@")[0].length <= 64 && !email.startsWith(".") && !email.includes("..") && !email.includes(".@") ? email : null;
};
const has = name => Boolean(String(process.env[name] || "").trim());
const phoneReady = () => has("WHATSAPP_TOKEN") && has("WHATSAPP_PHONE_NUMBER_ID");
const emailReady = () => hasResendApiKey() && has("EMAIL_FROM");
export function devOtpEnabled(method = PHONE) {
  if (method === PHONE && !whatsappLoginEnabled) return false;
  const setting = String(process.env.DEV_FIXED_OTP || "").trim().toLowerCase();
  return !isProduction() && !(method === "email" ? hasResendApiKey() : has("WHATSAPP_TOKEN")) &&
    ["", "1", "true", "on"].includes(setting);
}
export const methodAvailable = method => Boolean(process.env.SESSION_SECRET) &&
  (method !== PHONE || whatsappLoginEnabled) &&
  ((method === "email" ? emailReady() : phoneReady()) || devOtpEnabled(method));
const sessionCookie = token => `${COOKIE}=${token}; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax`;
const clearSessionCookie = () => `${COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`;
const identifier = body => {
  const method = body.method === "email" ? "email" : PHONE;
  return { method, value: method === "email" ? normalizeEmail(body.email) : normalizeInternationalPhone(body.phone) };
};
const aliases = (method, value) => method === PHONE && /^965\d{8}$/.test(value) ? [value, `+${value}`] : [value];

export function isAdmin(account) {
  if (!account) return false;
  const permitted = String(process.env.ADMIN_IDS || "").split(/[,;\n]+/).map(value => value.trim()).filter(Boolean);
  return permitted.some(value => {
    const email = normalizeEmail(value);
    if (email) return Boolean(account.email && account.email === email);
    const phone = normalizeInternationalPhone(value);
    return Boolean(phone && account.phone === phone);
  });
}

export function createAccountService(pool, { getBusiness }) {
  async function getOrCreateAccount(client, method, value) {
    // Only verified OTP identities reach this function. Never look up unverified contacts.
    const column = method === "email" ? "email" : "phone";
    const result = await client.query(
      `insert into accounts (${column}) values ($1) on conflict (${column}) do update set updated_at = now()
       returning id, phone, email`, [value]
    );
    return result.rows[0];
  }

  async function resolveSession(req) {
    const token = readCookie(req, COOKIE);
    if (!process.env.SESSION_SECRET || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const tokenHash = keyedHash(token, "session");
    const result = await pool.query(
      `select a.id, a.phone, a.email
       from employer_sessions s join accounts a on a.id = s.account_id
       where s.token_hash = $1 and s.expires_at > now()`, [tokenHash]
    );
    const account = result.rows[0];
    if (!account) return null;
    return { id: account.id, phone: account.phone || "", email: account.email || "", business: await getBusiness(account) };
  }

  async function blocked(account, contactPhone = "") {
    const values = [account.phone, account.email, normalizeInternationalPhone(contactPhone)].filter(Boolean);
    if (!values.length) return false;
    const result = await pool.query("select 1 from blocked_identities where identity_hash = any($1::text[]) limit 1",
      [[...new Set(values)].map(value => keyedHash(value, "blocked-identity"))]);
    return result.rowCount > 0;
  }

  async function postAuthenticationTemplate(phone, code) {
    try {
      const version = /^v\d+\.\d+$/.test(process.env.GRAPH_VERSION || "") ? process.env.GRAPH_VERSION : "v27.0";
      const response = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(process.env.WHATSAPP_PHONE_NUMBER_ID)}/messages`, {
        method: "POST", signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp", recipient_type: "individual", to: phone, type: "template",
          template: {
            name: process.env.WHATSAPP_OTP_TEMPLATE || "serve_login",
            language: { code: process.env.WHATSAPP_OTP_LANG || "en" },
            components: [
              { type: "body", parameters: [{ type: "text", text: code }] },
              { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] }
            ]
          }
        })
      });
      if (!response.ok) console.error("WhatsApp code delivery failed", response.status);
      return response.ok;
    } catch { console.error("WhatsApp code delivery unavailable"); return false; }
  }

  async function createOtp(req, res, body, sendJson) {
    const { method, value } = identifier(body);
    if (method === PHONE && !whatsappLoginEnabled) return sendJson(res, 503, { error: "login_coming_soon", field: "phone" });
    if (!value) return sendJson(res, 400, { error: `${method}_invalid`, field: method });
    if (!methodAvailable(method)) return sendJson(res, 503, { error: method === "email" ? "email_unavailable" : "login_coming_soon" });
    const linking = body.link === true ? await resolveSession(req) : null;
    if (body.link === true && !linking) return sendJson(res, 401, { error: "link_session_required" });
    const identityHash = keyedHash(value, `otp-${method}`);
    const identityHashes = aliases(method, value).map(alias => keyedHash(alias, `otp-${method}`));
    const ipHash = keyedHash(getClientIp(req), "otp-ip");
    const id = randomUUID();
    let code = "000000";
    if (!devOtpEnabled(method)) {
      do { code = String(randomInt(0, 1_000_000)).padStart(6, "0"); } while (code === "000000");
    }
    const client = await pool.connect();
    try {
      await client.query("begin");
      for (const lock of [`ip:${ipHash}`, `${method}:${identityHash}`].sort()) {
        await client.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [lock]);
      }
      const result = await client.query(
        `select
          count(*) filter(where phone_hash = any($1::text[]) and created_at > now()-interval '60 seconds')::int as minute_count,
          min(created_at) filter(where phone_hash = any($1::text[]) and created_at > now()-interval '60 seconds') as minute_oldest,
          count(*) filter(where phone_hash = any($1::text[]))::int as identity_count,
          min(created_at) filter(where phone_hash = any($1::text[])) as identity_oldest,
          count(*) filter(where ip_hash = $2)::int as ip_count,
          min(created_at) filter(where ip_hash = $2) as ip_oldest
         from employer_otp_send_events where created_at > now()-interval '1 hour'
         and (phone_hash = any($1::text[]) or ip_hash = $2)`, [identityHashes, ipHash]
      );
      const row = result.rows[0], delays = [], now = Date.now();
      if (row.minute_count >= 1) delays.push(Date.parse(row.minute_oldest) + 60_000 - now);
      if (row.identity_count >= 5) delays.push(Date.parse(row.identity_oldest) + 3_600_000 - now);
      if (row.ip_count >= 20) delays.push(Date.parse(row.ip_oldest) + 3_600_000 - now);
      const retryAfterSeconds = Math.max(0, ...delays.map(delay => Math.ceil(delay / 1000)));
      if (retryAfterSeconds > 0) {
        await client.query("rollback");
        return sendJson(res, 429, { error: "rate_limited", field: method, retryAfterSeconds });
      }
      const column = method === "email" ? "email" : "phone";
      await client.query(`update employer_otp_challenges set consumed_at=now() where method=$1 and ${column}=any($2::text[]) and consumed_at is null`, [method, aliases(method, value)]);
      await client.query("insert into employer_otp_send_events(phone_hash,ip_hash) values($1,$2)", [identityHash, ipHash]);
      await client.query(
        `insert into employer_otp_challenges(id,method,phone,email,code_hash,expires_at,account_id)
         values($1,$2,$3,$4,$5,now()+interval '5 minutes',$6)`,
        [id, method, method === PHONE ? value : null, method === "email" ? value : null,
          keyedHash(`${value}:${id}:${code}`, "otp-code"), linking?.id || null]
      );
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {}); throw error;
    } finally { client.release(); }
    if (!devOtpEnabled(method)) {
      const delivered = method === "email" ? await sendLoginEmail(value, code, body.lang) : await postAuthenticationTemplate(value, code);
      if (!delivered) {
        await pool.query("update employer_otp_challenges set consumed_at=now() where id=$1", [id]);
        return sendJson(res, 503, { error: "otp_delivery_failed", field: method });
      }
    }
    // Never log or return a code, including when development delivery is disabled.
    return sendJson(res, 200, { sent: true });
  }

  async function verifyOtp(req, res, body, sendJson) {
    const { method, value } = identifier(body), code = String(body.code || "");
    if (method === PHONE && !whatsappLoginEnabled) return sendJson(res, 503, { error: "login_coming_soon", field: "phone" });
    if (!value) return sendJson(res, 400, { error: `${method}_invalid`, field: method });
    const forbiddenFixedCode = code === "000000" && !devOtpEnabled(method);
    if (!/^\d{6}$/.test(code)) {
      return sendJson(res, 400, { error: "otp_invalid", field: "code" });
    }
    if (!methodAvailable(method)) return sendJson(res, forbiddenFixedCode ? 400 : 503,
      forbiddenFixedCode ? { error: "otp_invalid", field: "code" } : { error: method === "email" ? "email_unavailable" : "login_coming_soon" });
    const current = await resolveSession(req);
    const client = await pool.connect();
    let token, failure;
    try {
      await client.query("begin");
      await client.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`${method}:${keyedHash(value, `otp-${method}`)}`]);
      const column = method === "email" ? "email" : "phone";
      const result = await client.query(
        `select * from employer_otp_challenges where method=$1 and ${column}=any($2::text[])
         order by created_at desc limit 1 for update`, [method, aliases(method, value)]
      );
      const challenge = result.rows[0];
      if (!challenge || challenge.consumed_at || new Date(challenge.expires_at) <= new Date()) {
        failure = { status: 410, error: "otp_expired", field: "code" };
      } else if ((challenge.account_id && (body.link !== true || challenge.account_id !== current?.id)) ||
                 (body.link === true && !challenge.account_id)) {
        failure = { status: 403, error: "link_session_required" };
      } else if (forbiddenFixedCode || !safeEqual(challenge.code_hash, keyedHash(`${challenge[column]}:${challenge.id}:${code}`, "otp-code"))) {
        const attempts = Number(challenge.attempts) + 1;
        await client.query("update employer_otp_challenges set attempts=$2,consumed_at=case when $2>=5 then now() else null end where id=$1", [challenge.id, attempts]);
        failure = { status: 400, error: "otp_invalid", field: "code", attemptsRemaining: Math.max(0, 5 - attempts) };
      } else {
        let account;
        if (challenge.account_id) {
          const existing = await client.query(`select id from accounts where ${column}=$1`, [value]);
          if (existing.rows[0] && existing.rows[0].id !== current.id) {
            failure = { status: 409, error: "identity_in_use", field: method };
          } else {
            const updated = await client.query(`update accounts set ${column}=$2,updated_at=now() where id=$1 returning id,phone,email`, [current.id, value]);
            account = updated.rows[0];
            if (method === PHONE) {
              await client.query("update ads set whatsapp_verified=(whatsapp=$2) where account_id=$1", [current.id, value]);
            }
          }
        } else account = await getOrCreateAccount(client, method, value);
        await client.query("update employer_otp_challenges set consumed_at=now() where id=$1", [challenge.id]);
        if (!failure) {
          token = randomBytes(32).toString("base64url");
          await client.query("insert into employer_sessions(token_hash,account_id,phone,expires_at) values($1,$2,$3,now()+interval '30 days')",
            [keyedHash(token, "session"), account.id, account.phone || null]);
          if (challenge.account_id && readCookie(req, COOKIE)) {
            await client.query("delete from employer_sessions where token_hash=$1", [keyedHash(readCookie(req, COOKIE), "session")]);
          }
        }
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      if (error.code === "23505") return sendJson(res, 409, { error: "identity_in_use", field: method });
      throw error;
    } finally { client.release(); }
    if (failure) {
      const { status, ...details } = failure;
      return sendJson(res, status, details);
    }
    appendCookie(res, sessionCookie(token));
    const session = await resolveSession({ ...req, headers: { ...req.headers, cookie: `${COOKIE}=${token}` } });
    return sendJson(res, 200, { authenticated: true, ...session, isAdmin: isAdmin(session) });
  }

  async function deleteAccount(req, res, body, sendJson) {
    const account = await resolveSession(req);
    if (!account) return sendJson(res, 401, { error: "login_required" });
    if (body.confirm !== true) return sendJson(res, 400, { error: "confirmation_required" });
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("delete from employer_otp_challenges where account_id=$1 or (phone=$2 and $2 is not null) or (email=$3 and $3 is not null)",
        [account.id, account.phone || null, account.email || null]);
      // Keep anonymous send hashes until their short TTL: account deletion must
      // not reset paid-message/IP limits or let an attacker repeatedly resend.
      await client.query("delete from accounts where id=$1", [account.id]);
      await client.query("commit");
    } catch (error) { await client.query("rollback").catch(() => {}); throw error; }
    finally { client.release(); }
    appendCookie(res, clearSessionCookie());
    return sendJson(res, 200, { deleted: true });
  }

  async function handleApi(req, res, url, readJson, sendJson) {
    if (req.method === "GET" && url.pathname === "/api/account/me") {
      const account = await resolveSession(req);
      const csrfToken = issueCsrfToken(req, res);
      sendJson(res, 200, {
        authenticated: Boolean(account), id: account?.id || null, phone: account?.phone || "", email: account?.email || "",
        business: account?.business || null, isAdmin: isAdmin(account), csrfToken,
        loginAvailable: methodAvailable("email") || methodAvailable(PHONE), phoneLoginAvailable: methodAvailable(PHONE), emailLoginAvailable: methodAvailable("email"),
        whatsappLoginEnabled, whatsappConfigured: has("WHATSAPP_TOKEN"), defaultMethod: whatsappLoginEnabled && has("WHATSAPP_TOKEN") ? PHONE : "email",
        devFixedOtp: devOtpEnabled(PHONE), devFixedEmailOtp: devOtpEnabled("email")
      });
    } else if (req.method === "POST" && url.pathname === "/api/account/otp/request") {
      await createOtp(req, res, await readJson(req), sendJson);
    } else if (req.method === "POST" && url.pathname === "/api/account/otp/verify") {
      await verifyOtp(req, res, await readJson(req), sendJson);
    } else if (req.method === "POST" && url.pathname === "/api/account/logout") {
      const token = readCookie(req, COOKIE);
      if (token && process.env.SESSION_SECRET) await pool.query("delete from employer_sessions where token_hash=$1", [keyedHash(token, "session")]);
      appendCookie(res, clearSessionCookie());
      sendJson(res, 200, { loggedOut: true });
    } else if (req.method === "DELETE" && url.pathname === "/api/account") {
      await deleteAccount(req, res, await readJson(req), sendJson);
    } else return false;
    return true;
  }

  return { resolveSession, handleApi, blocked };
}
