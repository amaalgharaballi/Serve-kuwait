import { createHash, createPublicKey, verify } from "node:crypto";
import { fingerprint, WhatsAppError, MAX_EVENTS } from "./protocol.js";

export const TELNYX_WEBHOOK_PATH = "/api/whatsapp/telnyx";
const FIVE_MINUTES = 300_000;
const id = value => typeof value === "string" && value.length > 0 && value.length <= 1024;
const phone = value => typeof value === "string" && /^\+?\d{6,20}$/.test(value) ? value.replace(/^\+/, "") : null;
const address = value => phone(typeof value === "string" ? value : value?.phone_number);
const digest = parts => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

export function telnyxPublicKey(encoded) {
  try {
    if (typeof encoded !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) return null;
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length !== 32 || bytes.toString("base64") !== encoded) return null;
    return createPublicKey({key:Buffer.concat([Buffer.from("302a300506032b6570032100","hex"),bytes]),format:"der",type:"spki"});
  } catch { return null; }
}

// Empty string means verified. Reasons are fixed identifiers, never inputs.
export function telnyxSignatureFailure(raw, signature, timestamp, publicKey, now = Date.now()) {
  if (timestamp === undefined || timestamp === "") return "timestamp_missing";
  if (typeof timestamp !== "string" || !/^\d{1,12}$/.test(timestamp)) return "timestamp_invalid";
  // Telnyx signs Unix seconds, not JavaScript milliseconds. Preserve the
  // original header bytes below rather than reformatting the signed value.
  const age = now - Number(timestamp) * 1000;
  if (age > FIVE_MINUTES) return "timestamp_expired";
  if (age < -FIVE_MINUTES) return "timestamp_future";
  if (!Number.isFinite(age)) return "timestamp_invalid";
  if (signature === undefined || signature === "") return "signature_missing";
  if (typeof signature !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) return "signature_malformed";
  const key = telnyxPublicKey(publicKey);
  if (!key) return "public_key_invalid";
  if (!Buffer.isBuffer(raw)) return "raw_body_invalid";
  try {
    const bytes = Buffer.from(signature,"base64");
    if (bytes.length !== 64 || bytes.toString("base64") !== signature) return "signature_malformed";
    return verify(null,Buffer.concat([Buffer.from(`${timestamp}|`),raw]),key,bytes) ? "" : "signature_mismatch";
  } catch { return "verification_error"; }
}

export function validTelnyxSignature(raw, signature, timestamp, publicKey, now = Date.now()) {
  return telnyxSignatureFailure(raw,signature,timestamp,publicKey,now) === "";
}

export function telnyxKeys(config, contact, messageId) {
  return {
    contactKey:fingerprint(config.ledgerSecret,"telnyx-contact",config.telnyxFrom,contact),
    phoneKey:fingerprint(config.ledgerSecret,"telnyx-phone",config.telnyxFrom),
    messageKey:fingerprint(config.ledgerSecret,"telnyx-message",config.telnyxFrom,messageId)
  };
}

// Telnyx's messaging-profile envelope differs from Meta's envelope. Archive
// the complete signed event, but queue only genuine inbound text for Slack.
export function normalizeTelnyxEvents(envelope, config, now = Date.now()) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope) ||
      !envelope.data || typeof envelope.data !== "object") throw new WhatsAppError("invalid_payload");
  const {event_type:eventType,payload:p,occurred_at:occurredAt,id:eventId} = envelope.data;
  if (typeof eventType !== "string" || !eventType.startsWith("message.")) return [];
  if (!p || typeof p !== "object" || Array.isArray(p)) throw new WhatsAppError("invalid_payload");
  if (p.type !== "WHATSAPP") return [];
  const inbound = eventType === "message.received";
  const echo = eventType === "message.echo";
  if ((inbound && p.direction !== "inbound") || (!inbound && p.direction !== "outbound")) return [];
  const recipients = Array.isArray(p.to) ? p.to : [p.to];
  if (recipients.length > MAX_EVENTS) throw new WhatsAppError("too_many_events",413);
  const business = phone(config.telnyxFrom);
  if (!business || (inbound ? !recipients.some(to=>address(to)===business) : address(p.from)!==business)) return [];
  const body = p.body && typeof p.body === "object" ? p.body : {};
  const messageId = id(p.id) ? p.id : body.id;
  const time = Date.parse(occurredAt);
  if (!id(messageId) || !Number.isFinite(time) || time > now + FIVE_MINUTES) throw new WhatsAppError("invalid_payload");
  const type = typeof body.type === "string" && /^[a-z_]{1,50}$/.test(body.type) ? body.type :
    typeof p.text === "string" ? "text" : "unsupported";
  const text = type === "text" ? (typeof body.text?.body === "string" ? body.text.body :
    typeof p.text === "string" ? p.text : null) : null;
  const contacts = inbound ? [p.from] : recipients;
  return contacts.flatMap(recipient => {
    const contact = address(recipient);
    if (!contact) return [];
    const rawStatus = inbound ? "received" : echo ? "echo" : eventType === "message.read" ? "read" :
      (typeof recipient?.status === "string" && recipient.status ? recipient.status : eventType.slice(8));
    const status = rawStatus.slice(0,100);
    const ledgerStatus = ["delivery_failed","sending_failed","undeliverable"].includes(status) ? "failed" :
      status === "finalized" && p.errors?.length ? "failed" : status;
    const kind = inbound ? "incoming" : echo ? "echo" : "status";
    const identity = ["telnyx",kind,config.telnyxFrom,messageId,
      ...(!inbound && !echo ? [contact,eventType,status,id(eventId)?eventId:occurredAt] : [])];
    return [{
      archiveKey:digest(identity),
      dedupKey:fingerprint(config.ledgerSecret,"telnyx-event",...identity),
      ...telnyxKeys(config,contact,messageId),
      kind,status:inbound ? null : ledgerStatus,messageType:inbound ? type : null,eventAt:new Date(time),
      message:{direction:inbound?"in":"out",waId:contact,messageId,type:inbound||echo?type:"status",
        text:inbound||echo?text:null,status,raw:envelope}
    }];
  });
}
