import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const WEBHOOK_PATH = "/api/whatsapp/webhook";
export const MAX_BODY_BYTES = 4 * 1024 * 1024;
export const MAX_EVENTS = 1000;
export class WhatsAppError extends Error {
  constructor(code, status = 400) { super(code); this.name = "WhatsAppError"; this.status = status; }
}
export function cloudConfig(env = process.env) {
  return Object.freeze({
    enabled: env.WHATSAPP_CLOUD_ENABLED === "true",
    sendEnabled: env.WHATSAPP_SEND_ENABLED === "true",
    token: env.WHATSAPP_TOKEN || "",
    phoneId: env.WHATSAPP_PHONE_NUMBER_ID || "",
    appSecret: env.META_APP_SECRET || "",
    verifyToken: env.WHATSAPP_VERIFY_TOKEN || "",
    slackWebhookUrl: env.SLACK_WORKERS_WEBHOOK_URL || "",
    provider: env.TELNYX_WHATSAPP_FROM || env.TELNYX_API_KEY || env.TELNYX_PUBLIC_KEY || env.TELNYX_MESSAGING_PROFILE_ID ? "telnyx" : "meta",
    telnyxToken: env.TELNYX_API_KEY || "",
    telnyxPublicKey: env.TELNYX_PUBLIC_KEY || "",
    telnyxFrom: env.TELNYX_WHATSAPP_FROM || "",
    telnyxProfileId: env.TELNYX_MESSAGING_PROFILE_ID || "",
    telnyxDiagnostics: env.TELNYX_WEBHOOK_DIAGNOSTICS !== "false",
    ledgerSecret: env.SESSION_SECRET || env.TELNYX_API_KEY || "",
    version: "v25.0"
  });
}
export function sameSecret(left, right) {
  const digest = value => createHash("sha256").update(String(value)).digest();
  return timingSafeEqual(digest(left), digest(right));
}
export function validSignature(raw, signature, secret) {
  if (!secret || typeof signature !== "string" || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
}
export function fingerprint(secret, namespace, ...parts) {
  return createHmac("sha256", secret).update(JSON.stringify([namespace, ...parts])).digest("hex");
}
const identifier = value => typeof value === "string" && value.length > 0 && value.length <= 1024;
const number = value => typeof value === "string" && /^\d{6,20}$/.test(value);
const typeName = value => typeof value === "string" && /^[a-z_]{1,50}$/.test(value) ? value : "unsupported";

// The private message archive is explicitly requested by the owner. Fingerprints
// remain separate for dedup/window checks; neither archive nor secrets is public.
export function normalizeEvents(payload, config, now = Date.now()) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new WhatsAppError("invalid_payload");
  if (payload.object !== "whatsapp_business_account") return [];
  if (!Array.isArray(payload.entry)) throw new WhatsAppError("invalid_payload");
  if (payload.entry.length > MAX_EVENTS) throw new WhatsAppError("too_many_events", 413);
  const output = [];
  let updates = 0;
  function add(item, kind) {
    if (++updates > MAX_EVENTS) throw new WhatsAppError("too_many_events", 413);
    if (!item || !identifier(item.id)) return;
    const contact = kind === "incoming" ? item.from : item.recipient_id;
    if (!number(contact) || !/^\d{1,12}$/.test(String(item.timestamp || ""))) return;
    const time = Number(item.timestamp) * 1000;
    if (!Number.isFinite(time) || time > now + 5 * 60 * 1000) return;
    const status = kind === "status" ? (typeof item.status === "string" && item.status.length ? item.status.slice(0,100) : "unknown") : null;
    const base = [config.phoneId, item.id];
    const identity = [kind,...base,...(kind === "status" ? [status,String(item.timestamp)] : [])];
    output.push({
      // Archive idempotency must survive Meta app-secret rotation.
      archiveKey: createHash("sha256").update(JSON.stringify(identity)).digest("hex"),
      dedupKey: fingerprint(config.appSecret, kind, ...base, ...(kind === "status" ? [status, String(item.timestamp)] : [])),
      messageKey: fingerprint(config.appSecret, "message", ...base),
      contactKey: fingerprint(config.appSecret, "contact", config.phoneId, contact),
      phoneKey: fingerprint(config.appSecret, "phone", config.phoneId),
      kind, status, messageType: kind === "incoming" ? typeName(item.type) : null,
      eventAt: new Date(time),
      message: {
        direction: kind === "incoming" ? "in" : "out", waId: contact,
        messageId: item.id, type: kind === "incoming" ? typeName(item.type) : "status",
        text: kind === "incoming" && item.type === "text" && typeof item.text?.body === "string" ? item.text.body : null,
        status: status || "received", raw: item
      }
    });
  }
  let changes = 0;
  for (const entry of payload.entry) {
    if (!Array.isArray(entry?.changes)) continue;
    for (const change of entry.changes) {
      if (++changes > MAX_EVENTS) throw new WhatsAppError("too_many_events", 413);
      const value = change?.value;
      if (change?.field !== "messages" || value?.metadata?.phone_number_id !== config.phoneId) continue;
      for (const [key, kind] of [["messages", "incoming"], ["statuses", "status"]]) {
        if (value[key] != null && !Array.isArray(value[key])) throw new WhatsAppError("invalid_payload");
        for (const item of value[key] || []) add(item, kind);
      }
    }
  }
  return output;
}
