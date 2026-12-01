import { SAMPLE_JOB_CATALOG, SAMPLE_ADS } from "../public/sample.js";
import { isProduction } from "./security.js";

export const samplesEnabled = () => process.env.SAMPLE_DATA !== "off";
const columns = "id,created_at,expires_at,category,job_title,area,salary,benefits,poster_name,description";
const publicJob = row => ({
  ...row, title: row.job_title, kind: "hiring", lang: "en", is_sample: true,
  whatsapp: null, featured: false, hidden: false, business_slug: null
});

// Insert-only. Unique IDs serialize simultaneous Autoscale starts. Existing dates
// and contents (including expired examples) are never updated by startup.
export async function seedSampleJobs(pool, catalog = SAMPLE_JOB_CATALOG) {
  if (!samplesEnabled() || !catalog.length) return;
  const values = [];
  const tuples = catalog.map(ad => {
    const offset = values.length;
    values.push(ad.id, ad.category, ad.job_title, ad.area, ad.salary,
      ad.benefits || [], ad.poster_name, ad.description);
    return `(${Array.from({ length: 8 }, (_, i) => `$${offset + i + 1}`).join(",")})`;
  });
  await pool.query(`insert into sample_jobs
    (id,category,job_title,area,salary,benefits,poster_name,description)
    values ${tuples.join(",")} on conflict(id) do nothing`, values);
}

export async function listSampleJobs(pool) {
  if (!samplesEnabled()) return [];
  const result = await pool.query(`select ${columns} from sample_jobs where expires_at>now() order by created_at desc,id`);
  return result.rows.map(publicJob);
}

export function sampleWorkers() {
  return samplesEnabled() && !isProduction()
    ? SAMPLE_ADS.filter(ad => ad.kind === "seeking").map(ad => ({ ...ad, whatsapp: null }))
    : [];
}

export async function findSample(pool, id) {
  if (!samplesEnabled()) return null;
  if (id.startsWith("sample-worker-")) return sampleWorkers().find(ad => ad.id === id) || null;
  const result = await pool.query(`select ${columns} from sample_jobs where id=$1 and expires_at>now()`, [id]);
  return result.rows[0] ? publicJob(result.rows[0]) : null;
}
