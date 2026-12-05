import { randomUUID } from "node:crypto";
import { dayStart } from "./agent-policy.js";

export const usageDayFor = now => new Date(+dayStart(now)+10800000).toISOString().slice(0,10);

// One global daily row serializes API reservations across all application
// instances/chats. Failed/ambiguous attempts remain counted, never refunded.
export function createAgentBudget(pool,{now=()=>new Date()}={}) {
  async function check(cap,consume) {
    if (!Number.isSafeInteger(cap) || cap<0) throw Error("invalid_agent_cap");
    const client=await pool.connect(),date=now(),day=usageDayFor(date);
    try {
      await client.query("begin");
      await client.query(`insert into whatsapp_agent_daily_usage(usage_day,calls,updated_at)
        values($1,0,$2) on conflict(usage_day) do nothing`,[day,date]);
      const row=(await client.query(`select calls from whatsapp_agent_daily_usage
        where usage_day=$1 for update`,[day])).rows[0];
      const allowed=row.calls<cap;
      const count=row.calls+(allowed&&consume?1:0);
      if(allowed&&consume) await client.query(`update whatsapp_agent_daily_usage
        set calls=calls+1,updated_at=$2 where usage_day=$1`,[day,date]);
      if(count>=cap) {
        const text=`WhatsApp assistant daily Anthropic call cap reached (${cap}). New automatic replies are quiet until midnight Kuwait time.`;
        await client.query(`insert into whatsapp_messages
          (id,event_key,direction,wa_id,type,text,status,raw,slack_alert_state,created_at)
          values($1,$2,'out','system','agent_notice',$3,'notice',$4::jsonb,'pending',$5)
          on conflict(event_key) do nothing`,[randomUUID(),`agent-daily-cap:${day}`,text,
          JSON.stringify({agent_notice:{kind:"daily_cap",usage_day:day,cap}}),date]);
      }
      await client.query("commit");
      return allowed;
    } catch(error){await client.query("rollback").catch(()=>{});throw error;}
    finally{client.release();}
  }
  return {available:cap=>check(cap,false),take:cap=>check(cap,true)};
}
