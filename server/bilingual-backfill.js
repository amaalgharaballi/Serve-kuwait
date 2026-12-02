import { bilingualVersions } from "../public/bilingual-text.js";
import { BILINGUAL_COLUMN_NAMES, customTitleExpression } from "./ad-columns.js";

// Data-only, repeat-safe classification. Publish owns schema changes.
export async function backfillBilingualText(pool) {
  const columns = await pool.query(`select count(*)::int as count from information_schema.columns
    where table_schema=current_schema() and table_name='ads' and column_name=any($1::text[])`,
  [BILINGUAL_COLUMN_NAMES]);
  if (columns.rows[0].count !== BILINGUAL_COLUMN_NAMES.length) return { schemaPending: true };
  for (;;) {
    const { rows } = await pool.query(`select id,job_title,description,${customTitleExpression()} as job_title_custom,category
      from ads where
      ((${customTitleExpression()} or category='other') and title_en is null and title_ar is null and job_title<>'')
      or (note_en is null and note_ar is null and description<>'')
      limit 100`);
    if (!rows.length) return;
    for (const ad of rows) {
      const versions = bilingualVersions(ad);
      const custom = ad.job_title_custom || ad.category === "other";
      await pool.query(`update ads set
        title_en=case when title_en is null and title_ar is null then $2 else title_en end,
        title_ar=case when title_en is null and title_ar is null then $3 else title_ar end,
        note_en=case when note_en is null and note_ar is null then $4 else note_en end,
        note_ar=case when note_en is null and note_ar is null then $5 else note_ar end
        where id=$1 and job_title=$6 and description=$7`,
      [ad.id, custom ? versions.title_en : null, custom ? versions.title_ar : null,
        versions.note_en, versions.note_ar, ad.job_title, ad.description]);
    }
  }
}
