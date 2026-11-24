import pg from "pg";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  const result = await pool.query(
    "delete from ads where verified_at is null and created_at < now() - interval '24 hours'"
  );
  console.log(`Removed ${result.rowCount} expired unverified ads.`);
} catch (error) {
  console.error("Ad cleanup failed.", error.code || error.name);
  process.exitCode = 1;
} finally {
  await pool.end();
}
