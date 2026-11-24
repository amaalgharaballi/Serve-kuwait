import pg from "pg";

const sourceUrl = process.env.SUPABASE_URL || "https://fakbryjjjoyfyhierkhf.supabase.co";
const sourceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const databaseUrl = process.env.DATABASE_URL;
const expectedDatabaseOid = process.env.REPLIT_DEV_DATABASE_OID;
const pageSize = 1000;

if (!sourceKey || !databaseUrl) {
  console.error("Set SUPABASE_SERVICE_ROLE_KEY through Replit Secrets and use the Replit development DATABASE_URL.");
  process.exit(1);
}
if (!/^\d+$/.test(expectedDatabaseOid || "")) {
  console.error("Set REPLIT_DEV_DATABASE_OID to the database OID confirmed from Replit's development database.");
  process.exit(1);
}
if (!sourceUrl.startsWith("https://")) {
  console.error("The source Supabase URL must use HTTPS.");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
const tables = {
  ads: { order: "created_at.asc", columns: [
    "id", "created_at", "expires_at", "kind", "lang", "category", "job_title", "title",
    "area", "salary", "benefits", "can_transfer", "residency_title", "description",
    "poster_name", "whatsapp", "age", "delete_token", "verify_code", "verified_at",
    "featured", "hidden"
  ] },
  reports: { order: "id.asc", columns: ["id", "created_at", "ad_id"] },
  app_settings: { order: "id.asc", columns: ["id", "require_verification"] },
  wa_inbox: { order: "received_at.asc", columns: ["wamid", "received_at", "from_phone", "body", "handled"] }
};

function normalize(value, key) {
  if (value instanceof Date) return value.toISOString();
  if (value === null || value === undefined) return null;
  if (key === "id" && typeof value === "number") return String(value);
  if (typeof value === "string" && ["created_at", "expires_at", "verified_at", "received_at"].includes(key)) {
    return new Date(value).toISOString();
  }
  if (Array.isArray(value)) return value.map(item => normalize(item));
  if (typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(child => [child, normalize(value[child], child)]));
  }
  return value;
}

async function readSource(table, order) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const response = await fetch(
      `${sourceUrl}/rest/v1/${table}?select=*&order=${encodeURIComponent(order)}`,
      {
        headers: {
          apikey: sourceKey,
          authorization: `Bearer ${sourceKey}`,
          prefer: "count=exact",
          range: `${offset}-${offset + pageSize - 1}`
        }
      }
    );
    if (!response.ok) throw new Error(`Source export failed for ${table} (${response.status}).`);
    const page = await response.json();
    if (!Array.isArray(page)) throw new Error(`Source export returned an unexpected response for ${table}.`);
    rows.push(...page);
    const range = response.headers.get("content-range");
    const total = range?.split("/")[1];
    if (page.length < pageSize || (total && total !== "*" && rows.length >= Number(total))) break;
  }
  return rows;
}

async function insertRows(client, table, rows, columns) {
  if (!rows.length) return;
  const quotedColumns = columns.map(name => `"${name}"`).join(",");
  const supportsIdentityOverride = table === "reports" ? " overriding system value" : "";
  for (let start = 0; start < rows.length; start += 100) {
    const batch = rows.slice(start, start + 100);
    const params = [];
    const tuples = batch.map(row => {
      const values = columns.map(column => row[column]);
      const placeholders = values.map(value => {
        params.push(value);
        return `$${params.length}`;
      });
      return `(${placeholders.join(",")})`;
    });
    const conflict = table === "app_settings"
      ? "on conflict (id) do update set require_verification = excluded.require_verification"
      : table === "wa_inbox"
        ? "on conflict (wamid) do nothing"
        : "on conflict do nothing";
    await client.query(
      `insert into "${table}" (${quotedColumns})${supportsIdentityOverride} values ${tuples.join(",")} ${conflict}`,
      params
    );
  }
}

async function verifyRows(client, table, sourceRows, columns) {
  const count = await client.query(`select count(*)::int as count from "${table}"`);
  const targetCount = count.rows[0].count;
  if (targetCount !== sourceRows.length) {
    return { sourceCount: sourceRows.length, targetCount, matching: false };
  }
  if (table === "app_settings") {
    const target = await client.query(`select ${columns.map(name => `"${name}"`).join(",")} from app_settings order by id`);
    const matching = JSON.stringify(normalize(sourceRows)) === JSON.stringify(normalize(target.rows));
    return { sourceCount: sourceRows.length, targetCount, matching };
  }
  const key = table === "ads" ? "id" : table === "reports" ? "id" : "wamid";
  const sourceByKey = new Map(sourceRows.map(row => [String(row[key]), row]));
  const matchingRows = await client.query(`select ${columns.map(name => `"${name}"`).join(",")} from "${table}"`);
  const targetByKey = new Map(matchingRows.rows.map(row => [String(row[key]), row]));
  let matching = targetByKey.size === sourceByKey.size;
  for (const [id, source] of sourceByKey) {
    const target = targetByKey.get(id);
    if (!target || JSON.stringify(normalize(source)) !== JSON.stringify(normalize(target))) {
      matching = false;
      break;
    }
  }
  return { sourceCount: sourceRows.length, targetCount, matching };
}

try {
  const target = await pool.query(
    "select (select oid::text from pg_database where datname = current_database()) as oid, current_database() as name"
  );
  if (target.rows[0]?.oid !== expectedDatabaseOid) {
    throw new Error("DATABASE_URL does not point to the confirmed Replit development database.");
  }
  const schemaCheck = await pool.query(
    "select count(*)::int as count from information_schema.tables where table_schema = 'public' and table_name in ('ads','reports','app_settings','wa_inbox')"
  );
  if (schemaCheck.rows[0].count !== 4) {
    throw new Error("The Replit development schema is not ready; apply it before importing.");
  }
  const sourceRows = {};
  for (const [table, config] of Object.entries(tables)) {
    sourceRows[table] = await readSource(table, config.order);
    console.log(`Read ${sourceRows[table].length} source rows from ${table}.`);
  }

  const client = await pool.connect();
  try {
    await client.query("begin");
    for (const [table, config] of Object.entries(tables)) {
      await insertRows(client, table, sourceRows[table], config.columns);
    }
    const sourceSettings = sourceRows.app_settings.find(row => Number(row.id) === 1);
    if (!sourceSettings) {
      await client.query(
        "insert into app_settings (id, require_verification) values (1, false) on conflict (id) do nothing"
      );
    }
    await client.query("select setval(pg_get_serial_sequence('reports','id'), coalesce((select max(id) from reports), 1), true)");

    const checks = {};
    for (const [table, config] of Object.entries(tables)) {
      checks[table] = await verifyRows(client, table, sourceRows[table], config.columns);
    }
    await client.query("commit");
    console.log("Verification:", JSON.stringify(checks));
    if (Object.values(checks).some(check => !check.matching)) {
      console.error("Migration verification failed; source data was not changed. Resolve target conflicts before retrying.");
      process.exitCode = 2;
    } else {
      console.log("All exported records match the Replit development database. The Supabase source was read only.");
    }
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally { client.release(); }
} catch (error) {
  console.error("Migration stopped.", error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
