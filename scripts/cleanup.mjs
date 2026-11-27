import pg from "pg";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  const [challenges, events, sessions] = await Promise.all([
    pool.query("delete from employer_otp_challenges where expires_at < now() - interval '1 day' or consumed_at < now() - interval '1 day'"),
    pool.query("delete from employer_otp_send_events where created_at < now() - interval '2 hours'"),
    pool.query("delete from employer_sessions where expires_at < now()")
  ]);
  console.log(`Removed ${challenges.rowCount} old sign-in codes, ${events.rowCount} rate-limit records, and ${sessions.rowCount} expired sessions.`);
} catch (error) {
  console.error("Ad cleanup failed.", error.code || error.name);
  process.exitCode = 1;
} finally {
  await pool.end();
}
