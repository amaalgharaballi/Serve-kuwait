// Post-commit sourcing pipeline: when a worker posts a new ad, check the open
// employer requests and queue one durable Slack notice per match, so the team
// can offer the candidate to the employer. This is the seam where paid
// sourcing/placement fees attach later: every notice names the open request
// (the future billable placement) and the matching worker. Never delays or
// fails the ad-posting response, and never messages employers directly
// (business-initiated WhatsApp stays a human/template decision).
import { randomUUID } from "node:crypto";
import { selectWorkerMatches } from "./agent-matching.js";
import { plainText } from "./agent-policy.js";
import { localizedAdTitle, localizedAdArea } from "../../public/ad-labels.js";

export async function alertMatchingOpenRequests(pool,ad,{now=()=>new Date()}={}) {
  if (!ad || ad.kind!=="seeking" || !/^[a-f0-9-]{36}$/i.test(ad.id || "")) return {matched:0};
  const date=now();
  // Latest snapshot per chat only: a request superseded by a newer one for the
  // same chat is not re-alerted, and only recent open requests count.
  const requests=(await pool.query(`select id,chat_key,wa_id,language,role,category,area,salary_range_text,
      salary_min,salary_max,created_at from (
        select distinct on (chat_key) * from employer_requests
        where created_at>$1::timestamptz-interval '30 days'
        order by chat_key,created_at desc,id desc) latest
      where status='open' order by created_at desc limit 50`,[date])).rows;
  const candidate={...ad,hidden:false,expires_at:new Date(+date+1000)};
  let matched=0;
  for (const request of requests) {
    const selection=selectWorkerMatches({role:request.role,category:request.category,area:request.area},[candidate],date);
    if (selection.tier!=="same_role") continue;
    matched++;
    const lang=request.language==="ar"?"ar":"en";
    const salary=request.salary_range_text ||
      (request.salary_min!=null?`${request.salary_min}${request.salary_max!=null && request.salary_max!==request.salary_min?"–"+request.salary_max:""} KD`:"not given");
    const text=`New worker matches an open hiring request.\n`+
      `Worker: ${plainText(localizedAdTitle(candidate,"en"),80)} · ${candidate.area && candidate.area!=="Other"?plainText(localizedAdArea(candidate.area,"en"),60):"area not specified"} — https://servekuwait.com/a/${ad.id}?lang=${lang}\n`+
      `Request: ${plainText(request.role,80)} · ${request.area?plainText(localizedAdArea(request.area,"en"),60):"any area"} · Salary: ${plainText(salary,80,false)} · Employer: WhatsApp +${request.wa_id} (asked ${String(request.created_at).slice(0,10) || new Date(request.created_at).toISOString().slice(0,10)})\n`+
      `If it fits, message the employer from the WhatsApp Business app.`;
    await pool.query(`insert into whatsapp_messages
        (id,event_key,direction,wa_id,type,text,status,raw,slack_alert_state,created_at)
        values($1,$2,'out','system','agent_notice',$3,'notice',$4::jsonb,'pending',$5)
        on conflict(event_key) do nothing`,
    [randomUUID(),`worker-match:${ad.id}:${request.id}`,text.slice(0,1800),
      JSON.stringify({agent_notice:{kind:"worker_match",ad_id:ad.id,request_id:request.id}}),date]);
  }
  return {matched};
}
