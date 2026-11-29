import { isAdmin, normalizeEmail } from "./accounts.js";
import { normalizeInternationalPhone } from "../public/phone.js";
import { keyedHash } from "./security.js";

export function createAdminService(pool, resolveSession) {
  const json = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" });
    res.end(JSON.stringify(body));
  };
  return async function adminApi(req, res, url, readJson) {
    if (!url.pathname.startsWith("/api/admin/")) return false;
    const account = await resolveSession(req);
    if (!account) { json(res, 401, { error: "login_required" }); return true; }
    if (!isAdmin(account)) { json(res, 403, { error: "admin_required" }); return true; }
    const adRoute = url.pathname.match(/^\/api\/admin\/ads\/([0-9a-f-]{36})$/i);
    const blockRoute = url.pathname.match(/^\/api\/admin\/blocks\/([0-9a-f-]{36})$/i);
    if (url.pathname === "/api/admin/ads" && req.method === "GET") {
      const result = await pool.query(
        `select a.id,a.kind,a.job_title,a.title,a.description,a.area,a.whatsapp,a.hidden,a.created_at,a.expires_at,
          u.email as owner_email,u.phone as owner_phone,b.name as business_name,count(r.id)::int as report_count
         from ads a join accounts u on u.id=a.account_id left join businesses b on b.id=a.business_id
         left join reports r on r.ad_id=a.id group by a.id,u.id,b.id
         having a.hidden=true or count(r.id)>0 order by a.hidden desc,a.created_at desc limit 500`
      );
      json(res, 200, { ads: result.rows });
    } else if (adRoute && req.method === "PATCH") {
      const { action } = await readJson(req);
      if (!["hide", "restore"].includes(action)) { json(res, 400, { error: "action_invalid", field: "action" }); return true; }
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await client.query("update ads set hidden=$2 where id=$1 returning id", [adRoute[1], action === "hide"]);
        if (action === "restore" && result.rowCount) await client.query("delete from reports where ad_id=$1", [adRoute[1]]);
        await client.query("commit");
        json(res, result.rowCount ? 200 : 404, result.rowCount ? { updated: true } : { error: "not_found" });
      } catch (error) { await client.query("rollback").catch(() => {}); throw error; }
      finally { client.release(); }
    } else if (adRoute && req.method === "DELETE") {
      const result = await pool.query("delete from ads where id=$1 returning id", [adRoute[1]]);
      json(res, result.rowCount ? 200 : 404, result.rowCount ? { removed: true } : { error: "not_found" });
    } else if (url.pathname === "/api/admin/blocks" && req.method === "GET") {
      const result = await pool.query("select id,kind,label,created_at from blocked_identities order by created_at desc limit 500");
      json(res, 200, { blocks: result.rows });
    } else if (url.pathname === "/api/admin/blocks" && req.method === "POST") {
      const body = await readJson(req), kind = body.type;
      const value = kind === "email" ? normalizeEmail(body.value) : kind === "phone" ? normalizeInternationalPhone(body.value) : null;
      if (!value) { json(res, 400, { error: kind === "email" ? "email_invalid" : "phone_invalid", field: "value" }); return true; }
      const label = kind === "email" ? `${value[0]}***@${value.split("@")[1]}` : `+${value.slice(0, 3)}••••${value.slice(-4)}`;
      const result = await pool.query(
        `insert into blocked_identities(kind,identity_hash,label,created_by) values($1,$2,$3,$4)
         on conflict(identity_hash) do update set label=excluded.label returning id,kind,label,created_at`,
        [kind, keyedHash(value, "blocked-identity"), label, account.id]
      );
      json(res, 200, { block: result.rows[0] });
    } else if (blockRoute && req.method === "DELETE") {
      const result = await pool.query("delete from blocked_identities where id=$1 returning id", [blockRoute[1]]);
      json(res, result.rowCount ? 200 : 404, result.rowCount ? { removed: true } : { error: "not_found" });
    } else json(res, 404, { error: "not_found" });
    return true;
  };
}
