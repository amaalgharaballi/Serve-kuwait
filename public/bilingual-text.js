// Manual versions only: no model, network calls or automatic translation.
export const textLanguage = value => /\p{Script=Arabic}/u.test(value || "") ? "ar" : "en";
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
export function bilingualVersions(ad, existing = {}) {
  const result = {};
  for (const [prefix, legacy] of [["title", "job_title"], ["note", "description"]]) {
    const explicit = ["en", "ar"].some(language => own(ad, `${prefix}_${language}`));
    for (const language of ["en", "ar"]) {
      const key = `${prefix}_${language}`;
      result[key] = explicit ? (ad[key] ?? null) : (existing[key] ?? null);
    }
    if ((!explicit || (!result[`${prefix}_en`] && !result[`${prefix}_ar`])) && typeof ad[legacy] === "string" && ad[legacy].trim()) {
      result[`${prefix}_${textLanguage(ad[legacy])}`] = ad[legacy].trim();
    }
    if (!explicit && own(ad, legacy) && ad[legacy] === "") result[`${prefix}_${textLanguage(existing[legacy])}`] = null;
    for (const language of ["en", "ar"]) {
      const key = `${prefix}_${language}`;
      if (typeof result[key] === "string") result[key] = result[key].trim() || null;
    }
  }
  return result;
}
export function translatedText(ad, prefix, language, legacy) {
  return ad[`${prefix}_${language}`] || ad[`${prefix}_${language === "ar" ? "en" : "ar"}`] || ad[legacy] || "";
}
export function bilingualIssue(ad, { custom, feePattern, scopePattern }) {
  for (const prefix of ["title", "note"]) for (const language of ["en", "ar"]) {
    const field = `${prefix}_${language}`, value = ad[field];
    if (value == null || value === "") continue;
    const title = prefix === "title";
    if (typeof value !== "string") return { field, error: title ? "eJobOther" : "eDetails" };
    if (title && !custom) return { field, error: "eJobTitle" };
    if (value.length > (title ? 40 : 800) || (title && value.length < 2) ||
        (!title && ad.kind === "hiring" && value.length < 10)) return { field, error: title ? "eJobOther" : "eDetails" };
    if (title && scopePattern.test(value)) return { field, error: "eScope" };
    if ((title ? /\d{4,}/ : /\d{12}/).test(value)) return { field, error: "eId" };
    if (feePattern.test(value)) return { field, error: "eFees" };
  }
  return null;
}
