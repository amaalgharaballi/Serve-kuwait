// Fixed ad copy only. Never translate or replace poster-written text here.
import { STRINGS } from "./i18n.js?v=retired-samples-1";
import { displayJobTitle } from "./job-titles.js?v=custom-title-1";
import { translatedText } from "./bilingual-text.js?v=manual-bilingual-2";

export function localizedAdTitle(ad, language = "en") {
  if (ad.job_title_custom || ad.category === "other") return translatedText(ad, "title", language, "job_title");
  return displayJobTitle(ad, (STRINGS[language] || STRINGS.en).jobs);
}
export const localizedAdNote = (ad, language = "en") => translatedText(ad, "note", language, "description");

export const localizedAdArea = (area, language = "en") =>
  (STRINGS[language] || STRINGS.en).areas?.[area] || area || "";

export const localizedAdResidency = ad => ad.residency_title;

export function adSalaryLabels(language = "en") {
  return ({
    ar: { salaryLabel: "د.ك / شهرياً", salaryMissing: "الراتب غير محدد" },
    ur: { salaryLabel: "د.ک / ماہ", salaryMissing: "تنخواہ درج نہیں" },
    tl: { salaryLabel: "KD / buwan", salaryMissing: "Hindi tinukoy ang sahod" }
  })[language] || { salaryLabel: "KD / month", salaryMissing: "Salary not specified" };
}

export function adPostedTime(date, language = "en", now = Date.now()) {
  const value = new Date(date);
  if (!Number.isFinite(value.getTime())) return "";
  const strings = STRINGS[language] || STRINGS.en;
  const hours = Math.max(0, Math.floor((now - value.getTime()) / 36e5));
  if (hours < 1) return strings.now;
  if (language === "ar" && hours < 24) {
    if (hours === 1) return "قبل ساعة";
    if (hours === 2) return "قبل ساعتين";
    return `قبل ${hours} ${hours <= 10 ? "ساعات" : "ساعة"}`;
  }
  const locale = ({ en: "en-GB", ar: "ar-KW-u-nu-latn", ur: "ur-PK", tl: "fil-PH" })[language] || "en-GB";
  return hours < 24
    ? new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "narrow" }).format(-hours, "hour")
    : value.toLocaleDateString(locale, { day: "numeric", month: "short" });
}

export function adPageMetadata(ad, language = "en") {
  const strings = STRINGS[language] || STRINGS.en;
  const title = localizedAdTitle(ad, language);
  const area = localizedAdArea(ad.area, language);
  const arabic = language === "ar";
  const brand = arabic ? "سيرف الكويت" : "Serve Kuwait";
  const heading = arabic
      ? `${title}${ad.kind === "hiring" ? " — فرصة عمل" : " — يبحث عن عمل"}${area ? ` في ${area}` : ""}`
      : `${title} ${ad.kind === "hiring" ? "job" : "looking for work"}${area ? ` in ${area}` : ""}`;
  const benefits = (ad.benefits || []).map(key => strings.benefits[key] || key).join(arabic ? "، " : ", ");
  const salary = ad.salary === null || ad.salary === undefined || ad.salary === ""
    ? adSalaryLabels(language).salaryMissing : `${ad.salary} ${adSalaryLabels(language).salaryLabel}`;
  return {
    title: `${heading} · ${brand}`,
    description: [ad.poster_name, salary, benefits, localizedAdNote(ad, language).slice(0, 140)].filter(Boolean).join(". ")
  };
}
