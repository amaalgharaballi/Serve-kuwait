import { isValidInternationalPhone, normalizeInternationalPhone } from "../../public/phone.js";
import { fingerprint, WhatsAppError } from "./protocol.js";

export function createWhatsAppSender({ config, store, fetchImpl = globalThis.fetch, now = () => new Date() }) {
  function destination(to, optInConfirmed) {
    if (!config.enabled) throw new WhatsAppError("whatsapp_cloud_disabled", 503);
    if (!config.sendEnabled) throw new WhatsAppError("whatsapp_sending_disabled", 503);
    if (!config.token || !config.appSecret || !/^\d{5,32}$/.test(config.phoneId) || !/^v\d+\.\d+$/.test(config.version))
      throw new WhatsAppError("whatsapp_not_configured", 503);
    const phone = normalizeInternationalPhone(to);
    if (!isValidInternationalPhone(phone)) throw new WhatsAppError("invalid_recipient");
    if (optInConfirmed !== true) throw new WhatsAppError("recipient_opt_in_required");
    return phone;
  }
  async function post(to, content) {
    const payload = { messaging_product: "whatsapp", recipient_type: "individual", to, ...content };
    let outboundId;
    try { outboundId = await store.beginOutbound(payload); }
    catch { throw new WhatsAppError("whatsapp_state_unavailable", 503); }
    let messageId = null, accepted = false;
    try {
    let response;
    try {
      response = await fetchImpl(`https://graph.facebook.com/${config.version}/${config.phoneId}/messages`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
        headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
    } catch {
      // Delivery may have succeeded before a timeout. Never automatically retry.
      throw new WhatsAppError("whatsapp_delivery_unknown", 502);
    }
    if (!response.ok) {
      try { await response.body?.cancel(); } catch {}
      throw new WhatsAppError(response.status === 429 ? "whatsapp_rate_limited" : "whatsapp_provider_rejected", 502);
    }
    let result;
    try { result = await response.json(); } catch { throw new WhatsAppError("whatsapp_invalid_response", 502); }
    messageId = result?.messages?.[0]?.id;
    if (typeof messageId !== "string" || !messageId || messageId.length > 1024)
      throw new WhatsAppError("whatsapp_invalid_response", 502);
    accepted = true;
    await store.finishOutbound(outboundId,"accepted",messageId,{response:result});
    return { accepted: true, messageId };
    } catch (error) {
      const safe = error instanceof WhatsAppError ? error : new WhatsAppError(accepted ? "whatsapp_delivery_unknown" : "whatsapp_state_unavailable",502);
      const unknown = accepted || ["whatsapp_delivery_unknown","whatsapp_invalid_response"].includes(safe.message);
      try { await store.finishOutbound(outboundId,unknown ? "unknown" : "failed",messageId || null,{error:safe.message}); } catch {}
      throw safe;
    }
  }
  async function consent(to) {
    const phone = destination(to,true);
    let optedIn;
    try { optedIn = await store.hasOptIn(phone); } catch { throw new WhatsAppError("whatsapp_state_unavailable",503); }
    if (!optedIn) throw new WhatsAppError("recipient_opt_in_required");
    return phone;
  }
  const sender = {
    async sendText({ to, text, optInConfirmed = false }) {
      const phone = destination(to, optInConfirmed);
      if (typeof text !== "string" || !text.trim() || text.length > 4096) throw new WhatsAppError("invalid_message");
      const contactKey = fingerprint(config.appSecret, "contact", config.phoneId, phone);
      const phoneKey = fingerprint(config.appSecret, "phone", config.phoneId);
      let windowOpen;
      try { windowOpen = await store.hasReplyWindow(contactKey, phoneKey, now()); }
      catch { throw new WhatsAppError("whatsapp_state_unavailable", 503); }
      if (!windowOpen) throw new WhatsAppError("customer_service_window_closed");
      return post(phone, { type: "text", text: { preview_url: false, body: text } });
    },
    async sendTemplate({ to, name, language = "en", components = [], optInConfirmed = false }) {
      const phone = destination(to, optInConfirmed);
      let encoded;
      try { encoded = JSON.stringify(components); } catch { throw new WhatsAppError("invalid_template"); }
      if (typeof name !== "string" || !/^[a-z0-9_]{1,512}$/.test(name) ||
          typeof language !== "string" || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language) ||
          !Array.isArray(components) || components.length > 20 || encoded.length > 32768 ||
          components.some(component => !component || typeof component !== "object" || Array.isArray(component) ||
            !["header", "body", "button"].includes(component.type)))
        throw new WhatsAppError("invalid_template");
      return post(phone, { type: "template", template: { name, language: { code: language }, components } });
    },
    async deliveryStatus(messageId) {
      if (!config.enabled || !config.appSecret) throw new WhatsAppError("whatsapp_not_configured", 503);
      if (typeof messageId !== "string" || !messageId || messageId.length > 1024) throw new WhatsAppError("invalid_message_id");
      try {
        return await store.deliveryStatus(
          fingerprint(config.appSecret, "message", config.phoneId, messageId),
          fingerprint(config.appSecret, "phone", config.phoneId)
        );
      } catch { throw new WhatsAppError("whatsapp_state_unavailable", 503); }
    },
    async sendWhatsApp(to, text) {
      return sender.sendText({to:await consent(to),text,optInConfirmed:true});
    },
    async sendWhatsAppTemplate(to, templateName, lang = "en", params = []) {
      const phone=await consent(to);
      if (!Array.isArray(params)) throw new WhatsAppError("invalid_template");
      let components=[];
      if (params.length) {
        if (params.every(value=>typeof value==="string" || typeof value==="number"))
          components=[{type:"body",parameters:params.map(value=>({type:"text",text:String(value)}))}];
        else if (params.every(value=>value && ["header","body","button"].includes(value.type))) components=params;
        else if (params.every(value=>value && typeof value.type==="string")) components=[{type:"body",parameters:params}];
        else throw new WhatsAppError("invalid_template");
      }
      return sender.sendTemplate({to:phone,name:templateName,language:lang,components,optInConfirmed:true});
    }
  };
  return sender;
}
