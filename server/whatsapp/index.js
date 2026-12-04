import { cloudConfig, sameSecret, validSignature, normalizeEvents, MAX_BODY_BYTES, WEBHOOK_PATH, WhatsAppError } from "./protocol.js";
import { createWhatsAppStore } from "./store.js";
import { createWhatsAppSender } from "./sender.js";
import { createSlackAlerts } from "./slack.js";
import { TELNYX_WEBHOOK_PATH, telnyxPublicKey, validTelnyxSignature, normalizeTelnyxEvents } from "./telnyx.js";

function reply(res, status, value, plain = false) {
  res.writeHead(status, { "content-type": plain ? "text/plain; charset=utf-8" : "application/json; charset=utf-8",
    "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" });
  res.end(plain ? value : JSON.stringify(value));
}
async function rawBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      req.resume();
      throw new WhatsAppError("payload_too_large", 413);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
export function createWhatsAppCloud(pool, options = {}) {
  const config = options.config || cloudConfig();
  const store = options.store || createWhatsAppStore(pool);
  const alerts = createSlackAlerts({enabled:config.enabled,webhookUrl:config.slackWebhookUrl,store,fetchImpl:options.slackFetchImpl});
  const sender = createWhatsAppSender({ config, store, fetchImpl: options.fetchImpl, now: options.now });
  return {
    enabled: config.enabled,
    sender,
    sendWhatsApp: sender.sendWhatsApp,
    sendWhatsAppTemplate: sender.sendWhatsAppTemplate,
    startAlerts: alerts.start,
    stopAlerts: alerts.stop,
    async handleTelnyxWebhook(req, res, url) {
      if (url.pathname !== TELNYX_WEBHOOK_PATH) return false;
      if (!config.enabled) { reply(res,404,{error:"not_found"}); return true; }
      if (req.method !== "POST") {
        res.setHeader("allow","POST"); reply(res,405,{error:"method_not_allowed"}); return true;
      }
      if (!telnyxPublicKey(config.telnyxPublicKey) || !/^\+[1-9]\d{5,19}$/.test(config.telnyxFrom || "") || !config.ledgerSecret) {
        reply(res,503,{error:"whatsapp_not_configured"}); return true;
      }
      try {
        const raw = await rawBody(req);
        if (!validTelnyxSignature(raw,req.headers["telnyx-signature-ed25519"],req.headers["telnyx-timestamp"],config.telnyxPublicKey))
          throw new WhatsAppError("invalid_signature",401);
        if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers["content-type"] || "")))
          throw new WhatsAppError("unsupported_media_type",415);
        let payload;
        try { payload=JSON.parse(raw.toString("utf8")); } catch { throw new WhatsAppError("invalid_json"); }
        await store.record(normalizeTelnyxEvents(payload,config));
        setImmediate(alerts.kick);
        reply(res,200,{received:true});
      } catch(error) {
        if (error instanceof WhatsAppError) reply(res,error.status,{error:error.message});
        else { console.error("Telnyx webhook persistence failed"); reply(res,503,{error:"webhook_unavailable"}); }
      }
      return true;
    },
    async handleWebhook(req, res, url) {
      if (url.pathname !== WEBHOOK_PATH) return false;
      if (!config.enabled) { reply(res, 404, { error: "not_found" }); return true; }
      if (!["GET", "POST"].includes(req.method)) {
        res.setHeader("allow", "GET, POST"); reply(res, 405, { error: "method_not_allowed" }); return true;
      }
      if (req.method === "GET") {
        if (!config.verifyToken) { reply(res, 403, { error: "verification_failed" }); return true; }
        const challenge = url.searchParams.get("hub.challenge");
        if (url.searchParams.get("hub.mode") !== "subscribe" || !challenge || challenge.length > 1024 ||
            !sameSecret(url.searchParams.get("hub.verify_token") || "", config.verifyToken)) {
          reply(res, 403, { error: "verification_failed" }); return true;
        }
        reply(res, 200, challenge, true); return true;
      }
      if (!config.appSecret || !/^\d{5,32}$/.test(config.phoneId)) { reply(res, 503, { error: "whatsapp_not_configured" }); return true; }
      try {
        if (!/^sha256=[a-f0-9]{64}$/i.test(String(req.headers["x-hub-signature-256"] || "")))
          throw new WhatsAppError("invalid_signature", 401);
        const raw = await rawBody(req);
        if (!validSignature(raw, req.headers["x-hub-signature-256"], config.appSecret))
          throw new WhatsAppError("invalid_signature", 401);
        if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers["content-type"] || "")))
          throw new WhatsAppError("unsupported_media_type", 415);
        let payload;
        try { payload = JSON.parse(raw.toString("utf8")); } catch { throw new WhatsAppError("invalid_json"); }
        const events = normalizeEvents(payload, config);
        await store.record(events);
        // Durable queue is committed above; Slack delivery runs independently.
        setImmediate(alerts.kick);
        // No identities, provider IDs, message text, codes or ingestion counts in responses.
        reply(res, 200, { received: true });
      } catch (error) {
        if (error instanceof WhatsAppError) reply(res, error.status, { error: error.message });
        else {
          console.error("WhatsApp webhook persistence failed");
          reply(res, 503, { error: "webhook_unavailable" });
        }
      }
      return true;
    }
  };
}
