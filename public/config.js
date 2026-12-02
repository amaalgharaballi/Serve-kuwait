// Serve Kuwait — central settings. Change things here, not in app.js.

// Two kinds of ads. Keys must match the database check constraint.
//   hiring  = a business posting a job opening
//   seeking = a person posting that they want work
export const KINDS = ["hiring", "seeking"];

// Categories and job titles (approved 2026-11-21, plan v4.3). Order = chip order.
// Keys and title spellings must stay identical to the database check and the outreach bot
// (claude/outreach-agent-prompt.md). Translated labels live in i18n.js.
// Out of scope on purpose: drivers, delivery riders, household, construction. No part-time option.
export const CATEGORIES = [
  { key: "kitchen",      titles: ["Cook", "Assistant cook", "Kitchen helper", "Shawarma / grill cook", "Pizza maker", "Baker", "Sweets maker", "Kitchen supervisor", "Food prep / commis", "Steward / dishwasher", "Steward supervisor", "Butcher", "Juice maker"] },
  { key: "service_crew", titles: ["Waiter", "Restaurant crew", "Restaurant cashier", "Host", "Captain / head waiter", "Host / hostess"] },
  { key: "cafe",         titles: ["Barista", "Café attendant", "Juice / dessert bar staff", "Café supervisor"] },
  { key: "shop_sales",   titles: ["Salesman", "Saleswoman", "Cashier", "Supermarket staff", "Stock / merchandiser", "Store keeper / stock"] },
  { key: "cleaning",     titles: ["Cleaner (commercial)", "Cleaning company staff", "Hotel housekeeping", "Car wash", "Cleaning supervisor"] },
  { key: "salon",        titles: ["Barber", "Beautician", "Hair stylist", "Nail technician", "Makeup artist"] },
  { key: "other",        titles: null }   // free-text job title (2-40 chars); keep last
];

// "Other" can't be used for jobs that are out of scope. The server enforces this too.
export const OUT_OF_SCOPE = /(driver|delivery|rider|mandoob|delegate|maid|nanny|housemaid|house ?keeper|domestic|household|house boy|construction|mason|labou?r|scaffold|سائق|توصيل|مندوب|خادمة|خدم|مربية|منزل|بناء|عامل بناء|ड्राइवर|डिलीवरी|नौकरानी|ڈرائیور|ڈیلیوری|ماسی|کام والی|drayber|kasambahay|katulong|yaya)/i;

// Worker ads: residency transfer status. Employer ads: what's provided besides salary.
export const TRANSFER = ["ready", "needs_release", "unknown"];
export const BENEFITS = ["accommodation", "transport", "food"];

// Areas. Keys are stored in the database; translated labels live in i18n.js.
export const AREAS = ["Kuwait City", "Salmiya", "Hawalli", "Jabriya", "Farwaniya", "Jleeb Al-Shuyoukh", "Khaitan", "Shuwaikh", "Sharq",
  "Mirqab", "Rumaithiya", "Mishref", "Fahaheel", "Mangaf", "Mahboula", "Abu Halifa", "Jahra", "Ahmadi", "Other"];

// Languages: code (stored with each ad), native name, text direction, locale for dates.
// Set true to restore Urdu and Filipino everywhere without deleting translations.
export const ENABLE_EXTRA_LANGUAGES = false;
export const ALL_LANGS = [
  { code: "en", name: "English",  dir: "ltr", locale: "en-GB" },
  { code: "ar", name: "العربية",  dir: "rtl", locale: "ar-KW-u-nu-latn" },
  { code: "ur", name: "اردو",     dir: "rtl", locale: "ur-PK-u-nu-latn" },
  { code: "tl", name: "Filipino", dir: "ltr", locale: "fil-PH" }
];
export const LANGS = ALL_LANGS.filter(language => ENABLE_EXTRA_LANGUAGES || ["en", "ar"].includes(language.code));
export function normalizeLanguage(value, fallback = "en") {
  if (value == null || value === "") return normalizeLanguage(fallback || "en", "en");
  const code = String(value).trim().toLowerCase() === "fil" ? "tl" : String(value).trim().toLowerCase();
  return LANGS.some(language => language.code === code) ? code : "en";
}

export const AD_DAYS = 30;          // ads expire after this many days (also set in the database)
export const POSTS_PER_DAY = 3;     // per WhatsApp number (enforced in the database)

// Ads that ask for money are rejected by the private server API.
export const FEE_PATTERN = /(visa fee|pay (for|the) visa|registration fee|processing fee|placement fee|advance payment|security deposit|deposit required|pay a deposit|رسوم|عربون|فیس|फ़ीस|फीस|deposito)/i;
