import pg from "pg";
import { cleanupExpiredAuth } from "../server/cleanup.js";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  const result = await cleanupExpiredAuth(pool);
  console.log(result.skipped ? "Another instance is already cleaning up." :
    `Removed ${result.challenges} expired/used codes, ${result.events} old rate-limit records, and ${result.sessions} expired sessions. Expired ads remain renewable.`);
} catch (error) {
  console.error("Ad cleanup failed.", error.code || error.name);
  process.exitCode = 1;
} finally {
  await pool.end();
}
