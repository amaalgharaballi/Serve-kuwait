import { retireSampleJobs } from "./sample-jobs.js";

export async function cleanupExpiredAuth(pool, { whatsappEnabled = false } = {}) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const lock = await client.query("select pg_try_advisory_xact_lock(hashtextextended('serve-kuwait-cleanup',0)) as acquired");
    if (!lock.rows[0].acquired) {
      await client.query("rollback");
      return { skipped: true };
    }
    const challenges = await client.query("delete from employer_otp_challenges where expires_at<=now() or consumed_at is not null");
    const events = await client.query("delete from employer_otp_send_events where created_at<now()-interval '2 hours'");
    const sessions = await client.query("delete from employer_sessions where expires_at<=now()");
    await retireSampleJobs(client);
    if (whatsappEnabled) await client.query("delete from whatsapp_events where received_at<now()-interval '30 days'");
    await client.query("commit");
    // Expired ads are retained for owners to renew. Every public read filters expires_at.
    return { challenges: challenges.rowCount, events: events.rowCount, sessions: sessions.rowCount };
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally { client.release(); }
}

export function startCleanup(pool, options = {}) {
  const run = () => cleanupExpiredAuth(pool, options).catch(error => {
    console.error("Scheduled cleanup failed", error.code || error.name);
  });
  void run();
  const timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
