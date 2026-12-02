// Data-only retirement of fictional listings. Real ads and business/account
// records live in other tables and are deliberately never touched here.
export async function retireSampleJobs(pool) {
  const result = await pool.query("delete from sample_jobs");
  return result.rowCount;
}
