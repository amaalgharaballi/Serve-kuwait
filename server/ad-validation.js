// Shared ad validation: the single source of truth for what a valid ad is.
// Used by the public posting API (server/index.js) and the WhatsApp agent's
// create_worker_ad tool, so agent-created ads meet exactly the site's rules.
import { bilingualVersions, bilingualIssue } from "../public/bilingual-text.js";
import { isValidInternationalPhone, normalizeInternationalPhone } from "../public/phone.js";
import { EXPERIENCE_BANDS, SPOKEN_LANGUAGES } from "../public/worker-fields.js";
import {
  AREAS,
  BENEFITS,
  CATEGORIES,
  FEE_PATTERN,
  LANGS,
  OUT_OF_SCOPE,
  TRANSFER
} from "../public/config.js";

const allowedCategories = new Map(CATEGORIES.filter(category => category.titles).map(category => [category.key, new Set(category.titles)]));

export function validateAd(input, existing = {}) {
  let issue = null;
  const errors = [];
  const add = (condition, error, field) => {
    if (!condition) { const next={error,field}; errors.push(next); issue ||= next; }
  };
  const kind = input.kind;
  const category = String(input.category || "");
  const jobTitle = String(input.job_title || "").trim();
  const customJobTitle = category === "other" || input.job_title_custom === true;
  const versions = bilingualVersions(input, existing);
  if (!customJobTitle) {
    versions.title_en = input.title_en ?? null;
    versions.title_ar = input.title_ar ?? null;
  }
  const versionOptions={custom:customJobTitle,feePattern:FEE_PATTERN,scopePattern:OUT_OF_SCOPE};
  const versionErrors=input.validation_mode==="all"
    ? ["title_en","title_ar","note_en","note_ar"].map(field=>bilingualIssue({
        ...input,title_en:null,title_ar:null,note_en:null,note_ar:null,[field]:versions[field]
      },versionOptions)).filter(Boolean)
    : [bilingualIssue({...input,...versions},versionOptions)].filter(Boolean);
  for (const versionError of versionErrors) {
    const prefix = versionError.field.split("_")[0];
    const explicit = ["en", "ar"].some(language => Object.prototype.hasOwnProperty.call(input, `${prefix}_${language}`));
    const problem=explicit?versionError:{...versionError,field:prefix==="title"?"job_other":"description"};
    add(false,problem.error,problem.field);
  }
  const title = String(input.title || jobTitle).trim();
  const description = String(input.description || "").trim();
  const posterName = String(input.poster_name || "").trim();
  const area = String(input.area || "").trim();
  const whatsapp = normalizeInternationalPhone(input.whatsapp) || "";
  const language = String(input.lang || "");
  const salary = input.salary == null || input.salary === "" ? null : Number(input.salary);
  const age = input.age == null || input.age === "" ? null : Number(input.age);
  const benefits = Array.isArray(input.benefits) ? [...new Set(input.benefits)] : [];
  const canTransfer = input.can_transfer || (kind === "seeking" ? "unknown" : null);
  const experienceBand = input.experience_band == null || input.experience_band === "" ? null : input.experience_band;
  const languagesInput = input.languages_spoken ?? [];
  const languagesSpoken = Array.isArray(languagesInput) ? [...new Set(languagesInput)] : [];
  const residencyTitle = String(input.residency_title || "").trim() || null;
  const categoryTitles = allowedCategories.get(category);

  add(["hiring", "seeking"].includes(kind), "eGeneric", "kind");
  add(LANGS.some(languageOption => languageOption.code === language), "eGeneric", "lang");
  add(Boolean(categoryTitles) || category === "other", "eCategory", "category");
  add(input.job_title_custom == null || typeof input.job_title_custom === "boolean", "eJobTitle", "job_title");
  add(input.job_title_custom !== true || customJobTitle, "eJobTitle", "job_title");
  if (customJobTitle) {
    add(!OUT_OF_SCOPE.test(jobTitle), "eScope", "job_other");
    add(!/\d{4,}/.test(jobTitle), "eId", "job_other");
    add(jobTitle.length >= 2 && jobTitle.length <= 40, "eJobOther", "job_other");
  } else {
    add(Boolean(categoryTitles?.has(jobTitle)), "eJobTitle", "job_title");
  }
  add(title.length >= 2 && title.length <= 70, "eJobTitle", "job_title");

  if (kind === "seeking") {
    add(TRANSFER.includes(canTransfer), "eTransfer", "can_transfer");
    add(residencyTitle === null ||
      (residencyTitle.length >= 2 && residencyTitle.length <= 60 && !/\d{4,}/.test(residencyTitle)),
    "eResidency", "residency_title");
    add(salary === null || (Number.isInteger(salary) && salary >= 0 && salary <= 5000), "eSalary", "salary");
    add(area.length <= 40 && (area === "" || AREAS.includes(area)), "eArea", "area");
    add(description.length <= 800, "eDetails", "description");
    add(posterName.length >= 2 && posterName.length <= 60, "eName", "poster_name");
    add(age === null || (Number.isInteger(age) && age >= 18 && age <= 75), "eAge", "age");
    add(experienceBand === null || EXPERIENCE_BANDS.includes(experienceBand), "eExperience", "experience_band");
    add(Array.isArray(languagesInput) && languagesInput.length <= SPOKEN_LANGUAGES.length &&
      languagesSpoken.every(code => SPOKEN_LANGUAGES.some(option => option.code === code)), "eLanguages", "languages_spoken");
    add(isValidInternationalPhone(whatsapp), "ePhone", "whatsapp");
    add(input.in_kuwait === true, "eInKuwait", "in_kuwait");
    add(input.whatsapp_opt_in === undefined || typeof input.whatsapp_opt_in === "boolean", "eGeneric", "whatsapp_opt_in");
  } else {
    add(salary === null || (Number.isInteger(salary) && salary >= 0 && salary <= 5000), "eSalary", "salary");
    add(description.length >= 10 && description.length <= 800, "eDetails", "description");
    add(posterName.length >= 2 && posterName.length <= 80, "eName", "poster_name");
    add(area.length <= 40 && AREAS.includes(area), "eArea", "area");
    add(isValidInternationalPhone(whatsapp), "ePhone", "whatsapp");
    add(age === null, "eAge", "age");
    add(input.is_business === true, "eBusinessCheck", "is_business");
    add(input.no_fees === true, "eNoFeesCheck", "no_fees");
    add(canTransfer === null, "eTransfer", "can_transfer");
    add(residencyTitle === null, "eResidency", "residency_title");
    add(experienceBand === null, "eExperience", "experience_band");
    add(Array.isArray(languagesInput) && languagesSpoken.length === 0, "eLanguages", "languages_spoken");
  }
  add(benefits.every(benefit => BENEFITS.includes(benefit)) && (kind === "hiring" || benefits.length === 0), "eBenefits", "benefits");
  const feeText = `${title} ${description}`;
  const feeMatch = FEE_PATTERN.test(feeText);
  add(!feeMatch, "eFees", FEE_PATTERN.test(title) ? "job_title" : "description");
  const idField = /\d{12}/.test(residencyTitle || "") ? "residency_title" : "description";
  add(!/\d{12}/.test(`${description} ${residencyTitle || ""}`), "eId", idField);

  if (issue) return input.validation_mode==="all" ? {...issue,errors} : issue;
  return {
    ad: {
      ...versions, kind, lang: language, category, job_title: jobTitle, job_title_custom: customJobTitle, title, area, salary, benefits,
      can_transfer: canTransfer, residency_title: residencyTitle, description,
      poster_name: posterName, whatsapp, age, experience_band: experienceBand, languages_spoken: languagesSpoken,
      whatsapp_opt_in: kind === "seeking" && (input.whatsapp_opt_in === undefined ? existing.whatsapp_opt_in === true : input.whatsapp_opt_in === true)
    }
  };
}
