// Spoken languages are profile facts, not additional interface locales.
export const EXPERIENCE_BANDS = ["0-1", "1-3", "3-5", "5+"];
export const SPOKEN_LANGUAGES = [
  { code: "en", en: "English", ar: "إنجليزي" },
  { code: "ar", en: "Arabic", ar: "عربي" },
  { code: "hi", en: "Hindi", ar: "هندي" },
  { code: "ur", en: "Urdu", ar: "أردو" },
  { code: "tl", en: "Tagalog", ar: "تاغالوغ" },
  { code: "ml", en: "Malayalam", ar: "مالايالام" },
  { code: "bn", en: "Bengali", ar: "بنغالي" },
  { code: "ne", en: "Nepali", ar: "نيبالي" },
  { code: "si", en: "Sinhala", ar: "سنهالي" },
  { code: "ta", en: "Tamil", ar: "تاميل" }
];

export function workerProfileFacts(ad, language = "en") {
  if (ad.kind !== "seeking") return [];
  const arabic = language === "ar";
  const facts = [];
  if (EXPERIENCE_BANDS.includes(ad.experience_band)) {
    const years = ad.experience_band.replace("-", "–");
    const arabicBands = { "0-1": "خبرة 0–1 سنة", "1-3": "خبرة 1–3 سنوات", "3-5": "خبرة 3–5 سنوات", "5+": "خبرة +5 سنوات" };
    facts.push(arabic ? arabicBands[ad.experience_band] : `${years} years’ experience`);
  }
  const languages = (Array.isArray(ad.languages_spoken) ? ad.languages_spoken : [])
    .map(code => SPOKEN_LANGUAGES.find(item => item.code === code))
    .filter(Boolean).map(item => item[arabic ? "ar" : "en"]);
  if (languages.length) facts.push(languages.join(arabic ? "، " : " · "));
  return facts;
}
