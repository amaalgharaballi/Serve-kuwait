import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const isProduction = () => process.env.NODE_ENV === "production" ||
  process.env.REPLIT_DEPLOYMENT === "1" || process.env.REPLIT_DEPLOYMENT === "true";

export function keyedHash(value, purpose) {
  if (!process.env.SESSION_SECRET) throw new Error("SESSION_SECRET is required");
  return createHmac("sha256", process.env.SESSION_SECRET).update(`${purpose}:${value}`).digest("hex");
}

export function safeEqual(left, right) {
  const a = Buffer.from(String(left || "")), b = Buffer.from(String(right || ""));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

export function readCookie(req, name) {
  for (const pair of String(req.headers.cookie || "").split(";")) {
    const position = pair.indexOf("=");
    if (pair.slice(0, position).trim() === name) return pair.slice(position + 1).trim();
  }
  return "";
}

export function appendCookie(res, value) {
  const previous = res.getHeader("set-cookie");
  res.setHeader("set-cookie", [...(Array.isArray(previous) ? previous : previous ? [previous] : []), value]);
}

export function getClientIp(req) {
  // The last address is appended by the trusted ingress, not supplied by the client.
  const addresses = String(req.headers["x-forwarded-for"] || "").split(",").map(value => value.trim()).filter(Boolean);
  return addresses.at(-1) || String(req.socket?.remoteAddress || "unknown").replace(/^::ffff:/, "");
}

export function applySecurityHeaders(req, res) {
  const nonce = randomBytes(18).toString("base64url");
  req.cspNonce = nonce;
  const ancestors = isProduction()
    ? "'none'"
    : "'self' https://replit.com https://*.replit.com https://*.replit.dev";
  res.setHeader("Content-Security-Policy", [
    "default-src 'self'", `script-src 'self' 'nonce-${nonce}'`, "style-src 'self'",
    "font-src 'self'", "img-src 'self' data:", "connect-src 'self'", "object-src 'none'",
    "base-uri 'none'", "form-action 'self'", `frame-ancestors ${ancestors}`,
    ...(isProduction() ? ["upgrade-insecure-requests"] : [])
  ].join("; "));
  if (isProduction()) res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cache-Control", "no-store");
}

function validCsrfCookie(value) {
  const [token, signature, extra] = String(value || "").split(".");
  return !extra && /^[A-Za-z0-9_-]{43}$/.test(token || "") &&
    /^[a-f0-9]{64}$/.test(signature || "") &&
    safeEqual(signature, keyedHash(token, "csrf")) ? token : "";
}

export function issueCsrfToken(req, res) {
  const existing = readCookie(req, "sk_csrf");
  const valid = validCsrfCookie(existing);
  if (valid) return valid;
  const token = randomBytes(32).toString("base64url");
  appendCookie(res, `sk_csrf=${token}.${keyedHash(token, "csrf")}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`);
  return token;
}

export function csrfFailure(req) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return "";
  const origin = req.headers.origin;
  if (origin) {
    try {
      const source = new URL(origin);
      const localHttp = !isProduction() && source.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(source.hostname);
      if (source.host.toLowerCase() !== String(req.headers.host || "").toLowerCase() ||
          (source.protocol !== "https:" && !localHttp)) return "origin_not_allowed";
    } catch { return "origin_not_allowed"; }
  }
  if (req.headers["sec-fetch-site"] === "cross-site") return "origin_not_allowed";
  if (!process.env.SESSION_SECRET) return "csrf_invalid";
  const token = validCsrfCookie(readCookie(req, "sk_csrf"));
  return token && safeEqual(token, req.headers["x-csrf-token"]) ? "" : "csrf_invalid";
}
