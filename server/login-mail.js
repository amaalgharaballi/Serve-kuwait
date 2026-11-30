import { normalizeLanguage } from "../public/config.js";

// Uppercase is canonical; also accept the app Secret already saved in lowercase.
const resendApiKey = () => String(process.env.RESEND_API_KEY || "").trim() ||
  String(process.env.resend_api_key || "").trim();
export const hasResendApiKey = () => Boolean(resendApiKey());

const COPY = {
  en: { subject: "Your Serve Kuwait code", body: "Your Serve Kuwait code is {code}.\nIt expires in 5 minutes.\nIf you did not request this code, ignore this email." },
  ar: { subject: "رمزك في سيرف الكويت", body: "رمزك في سيرف الكويت هو {code}.\nتنتهي صلاحيته خلال 5 دقائق.\nإذا لم تطلب هذا الرمز، تجاهل هذه الرسالة." },
  ur: { subject: "آپ کا سرو کویت کوڈ", body: "آپ کا سرو کویت کوڈ {code} ہے۔\nیہ 5 منٹ میں ختم ہو جائے گا۔\nاگر آپ نے یہ کوڈ نہیں مانگا تو اس ای میل کو نظر انداز کریں۔" },
  tl: { subject: "Ang Serve Kuwait code mo", body: "Ang Serve Kuwait code mo ay {code}.\nMag-e-expire ito sa loob ng 5 minuto.\nKung hindi mo ito hiniling, huwag pansinin ang email na ito." }
};

export async function sendLoginEmail(email, code, language) {
  const text = COPY[normalizeLanguage(language)];
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Bearer ${resendApiKey()}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: [email],
        subject: text.subject,
        text: text.body.replace("{code}", code)
      })
    });
    if (response.ok) console.info(`[${new Date().toISOString()}] Email code accepted by Resend`, response.status);
    else console.error("Email code delivery failed", response.status);
    return response.ok;
  } catch {
    console.error("Email code delivery unavailable");
    return false;
  }
}
