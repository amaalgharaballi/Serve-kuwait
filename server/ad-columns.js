export const BILINGUAL_COLUMN_NAMES = Object.freeze(["title_en", "title_ar", "note_en", "note_ar"]);
// JSON lookup returns null for absent keys. Unlike COALESCE(title_en, ...),
// this also works when an older row type has no bilingual columns at all.
export const BILINGUAL_AD_COLUMNS = BILINGUAL_COLUMN_NAMES
  .map(name => `to_jsonb(ads)->>'${name}' as ${name}`).join(", ");
