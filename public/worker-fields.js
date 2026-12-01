// Spoken languages are profile facts, not additional interface locales.
export const EXPERIENCE_BANDS = ["0-1", "1-3", "3-5", "5+"];
export const SPOKEN_LANGUAGES = [
  { code: "en", en: "English", ar: "الإنجليزية" },
  { code: "ar", en: "Arabic", ar: "العربية" },
  { code: "hi", en: "Hindi", ar: "الهندية" },
  { code: "ur", en: "Urdu", ar: "الأردية" },
  { code: "tl", en: "Tagalog", ar: "التاغالوغية" },
  { code: "ml", en: "Malayalam", ar: "المالايالامية" },
  { code: "bn", en: "Bengali", ar: "البنغالية" },
  { code: "ne", en: "Nepali", ar: "النيبالية" },
  { code: "si", en: "Sinhala", ar: "السنهالية" },
  { code: "ta", en: "Tamil", ar: "التاميلية" }
];

export function workerProfileFacts(ad, language = "en") {
  if (ad.kind !== "seeking") return [];
  const arabic = language === "ar";
  const facts = [];
  if (EXPERIENCE_BANDS.includes(ad.experience_band)) {
    const years = ad.experience_band.replace("-", "–");
    facts.push(arabic ? `الخبرة: ${years} سنة` : `${years} years’ experience`);
  }
  const languages = (Array.isArray(ad.languages_spoken) ? ad.languages_spoken : [])
    .map(code => SPOKEN_LANGUAGES.find(item => item.code === code))
    .filter(Boolean).map(item => item[arabic ? "ar" : "en"]);
  if (languages.length) facts.push(languages.join(arabic ? "، " : " · "));
  return facts;
}
