export const BILINGUAL_COLUMN_NAMES = Object.freeze(["title_en", "title_ar", "note_en", "note_ar"]);
// JSON lookup returns null for absent keys. Unlike COALESCE(title_en, ...),
// this also works when an older row type has no bilingual columns at all.
export const BILINGUAL_AD_COLUMNS = BILINGUAL_COLUMN_NAMES
  .map(name => `to_jsonb(ads)->>'${name}' as ${name}`).join(", ");

// Old records keep their legacy flag; new writes may use the nullable flag
// without relaxing or replacing production's existing CHECK constraint.
export function customTitleExpression(table = "ads") {
  if (!["ads", "a"].includes(table)) throw new Error("Unsupported internal ad alias");
  return `(${table}.job_title_custom or coalesce((to_jsonb(${table})->>'job_title_manual')::boolean, false))`;
}
export function legacyCustomTitleFlag(ad) {
  return ad.job_title_custom === true && (ad.kind === "seeking" || ad.category === "other");
}
