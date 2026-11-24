import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { spawn } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import pg from "pg";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const expectedOid = process.env.REPLIT_DEV_DATABASE_OID;
if (!/^\d+$/.test(expectedOid || "")) {
  throw new Error("Set REPLIT_DEV_DATABASE_OID to the confirmed Replit development database OID.");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const marker = `API flow test ${randomUUID()}`;
const created = [];

function requestWithHost(port, path, host) {
  return new Promise((resolvePromise, reject) => {
    const request = httpRequest({
      hostname: "127.0.0.1",
      port,
      path,
      headers: { host }
    }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", chunk => { body += chunk; });
      response.on("end", () => resolvePromise({ status: response.statusCode, body }));
    });
    request.once("error", reject);
    request.end();
  });
}

async function unusedPort() {
  const server = createNetServer();
  await new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  const port = server.address().port;
  await new Promise((resolvePromise, reject) => server.close(error => error ? reject(error) : resolvePromise()));
  return port;
}

async function waitFor(url, child) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error("The test application exited before becoming ready.");
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await delay(100);
  }
  throw new Error("The test application did not become ready.");
}

async function postAd(origin, kind) {
  const phone = `${["4", "5", "6", "9"][randomInt(0, 4)]}${String(randomInt(0, 10_000_000)).padStart(7, "0")}`;
  const description = `${marker} describes a suitable Kuwait service job.`;
  const body = {
    kind,
    lang: "en",
    category: kind === "hiring" ? "cafe" : "cleaning",
    job_title: kind === "hiring" ? "Barista" : "Cleaner (commercial)",
    area: "Salmiya",
    salary: 200,
    benefits: kind === "hiring" ? ["food"] : [],
    can_transfer: kind === "seeking" ? "ready" : null,
    residency_title: null,
    description,
    poster_name: "Serve Kuwait Test",
    whatsapp: phone,
    age: kind === "seeking" ? 30 : null,
    is_business: kind === "hiring",
    no_fees: kind === "hiring",
    in_kuwait: kind === "seeking"
  };
  const response = await fetch(`${origin}/api/ads`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  assert.equal(response.status, 201, `The ${kind} test ad should be accepted.`);
  const result = await response.json();
  created.push({ id: result.id, token: result.deleteToken, description });
  assert.equal(result.status, "live");
  assert.equal(result.verificationCode, null);
  return result;
}

async function main() {
  const target = await pool.query(
    "select (select oid::text from pg_database where datname = current_database()) as oid"
  );
  if (target.rows[0]?.oid !== expectedOid) {
    throw new Error("DATABASE_URL does not point to the confirmed Replit development database.");
  }
  const port = await unusedPort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server/index.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk.toString(); });
  child.stderr.on("data", chunk => { output += chunk.toString(); });
  try {
    await waitFor(`${origin}/health`, child);
    const hiring = await postAd(origin, "hiring");
    const seeking = await postAd(origin, "seeking");

    const listings = await fetch(`${origin}/api/ads`).then(response => response.json());
    const publicHiring = listings.find(row => row.id === hiring.id);
    assert.ok(publicHiring, "A live job opening should appear in the public list.");
    assert.equal(Object.hasOwn(publicHiring, "delete_token"), false);
    assert.equal(Object.hasOwn(publicHiring, "verify_code"), false);

    const hiringPage = await requestWithHost(port, `/a/${hiring.id}`, "servekuwait.com");
    const hiringHtml = hiringPage.body;
    assert.equal(hiringPage.status, 200);
    assert.match(hiringHtml, /"@type":"JobPosting"/);
    assert.doesNotMatch(hiringHtml, /name="robots" content="noindex"/);

    const workerPage = await requestWithHost(port, `/a/${seeking.id}`, "servekuwait.com");
    const workerHtml = workerPage.body;
    assert.equal(workerPage.status, 200);
    assert.match(workerHtml, /name="robots" content="noindex"/);
    assert.doesNotMatch(workerHtml, /"@type":"JobPosting"/);

    const sitemap = await fetch(`${origin}/sitemap.xml`).then(response => response.text());
    assert.match(sitemap, new RegExp(`/a/${hiring.id}`));
    assert.doesNotMatch(sitemap, new RegExp(`/a/${seeking.id}`));

    for (let i = 0; i < 3; i++) {
      const report = await fetch(`${origin}/api/ads/${hiring.id}/report`, { method: "POST" });
      assert.equal(report.status, 201);
    }
    const afterReports = await fetch(`${origin}/api/ads`).then(response => response.json());
    assert.equal(afterReports.some(row => row.id === hiring.id), false, "Three reports should hide a listing.");

    for (const ad of created) {
      const removal = await fetch(`${origin}/api/ads/${ad.id}/remove`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: ad.token })
      });
      assert.equal((await removal.json()).removed, true, "The private removal token should remove its own ad.");
    }
    console.log("PASS posting, private tokens, reports, removal, JobPosting data, worker noindex, and sitemap filtering.");
  } finally {
    for (const ad of created) {
      await pool.query("delete from ads where id = $1 or description = $2", [ad.id, ad.description]).catch(() => {});
    }
    await pool.query("delete from ads where description like $1", [`%${marker}%`]).catch(() => {});
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([
        new Promise(resolvePromise => child.once("exit", resolvePromise)),
        delay(2_000)
      ]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    if (output.includes("Request failed")) console.error(output);
  }
}

try {
  await main();
} catch (error) {
  console.error(`FAIL ${error.stack || error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
