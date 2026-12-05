// 30-day ad check-in: when a worker's opt-in ad reaches its expiry, send one
// approved template asking whether they found a job or want to renew. Replies
// arrive as ordinary inbound messages and open a fresh 24-hour window, so the
// recruiter agent handles them. Requires an approved WhatsApp template named
// by WHATSAPP_RENEWAL_TEMPLATE (off when unset); only opt-in ads are eligible
// and a global STOP always wins via the sender's own consent checks. One
// message per ad per expiry cycle, claimed durably before sending; a failed
// or ambiguous send is archived and never retried.
import { randomUUID } from "node:crypto";

export function createRenewalWorker({pool,cloud,sender,env=process.env,now=()=>new Date()}) {
  const template=String(env.WHATSAPP_RENEWAL_TEMPLATE || "").trim();
  const enabled=!!pool && cloud.enabled && cloud.provider==="telnyx" && cloud.sendEnabled &&
    /^[a-z0-9_]{1,512}$/.test(template);
  let timer,running=null,stopped=false;
  async function tick() {
    if(!enabled || stopped)return;
    const date=now();
    const rows=(await pool.query(`select a.id,a.whatsapp,a.lang,a.expires_at from ads a
        where a.kind='seeking' and a.hidden=false and a.whatsapp_opt_in=true
        and a.expires_at<=$1 and a.expires_at>$1::timestamptz-interval '3 days'
        and not exists(select 1 from whatsapp_messages m
          where m.event_key='ad-renewal:'||a.id||':'||to_char(a.expires_at at time zone 'UTC','YYYY-MM-DD'))
        order by a.expires_at,a.id limit 30`,[date])).rows;
    for (const ad of rows) {
      if (stopped) return;
      const eventKey=`ad-renewal:${ad.id}:${new Date(ad.expires_at).toISOString().slice(0,10)}`;
      const id=randomUUID();
      const claim=await pool.query(`insert into whatsapp_messages
          (id,event_key,direction,wa_id,type,text,status,raw,slack_alert_state,created_at)
          values($1,$2,'out',$3,'renewal_checkin',null,'queued',$4::jsonb,null,$5)
          on conflict(event_key) do nothing returning id`,
      [id,eventKey,String(ad.whatsapp || "").replace(/^\+/,""),
        JSON.stringify({renewal:{ad_id:ad.id,template,language:ad.lang==="ar"?"ar":"en_US"}}),date]);
      if (!claim.rowCount) continue; // Another instance owns this ad's cycle.
      let status="send_failed",extra={};
      try {
        const result=await sender.sendWhatsAppTemplate(ad.whatsapp,template,ad.lang==="ar"?"ar":"en_US",[]);
        status="sent";extra={provider_message_id:result.messageId};
      } catch(error) {
        // recipient_opt_in_required (STOP or revoked), window/template issues:
        // archive the reason label only, never provider details, never retry.
        extra={error:String(error?.message || "send_failed").slice(0,120)};
      }
      await pool.query(`update whatsapp_messages set status=$2,raw=raw || $3::jsonb where id=$1`,
        [id,status,JSON.stringify(extra)]);
    }
  }
  function kick() {
    if(!enabled || stopped || running)return running;
    running=tick().catch(()=>{console.error("Ad renewal check-in worker failed");})
      .finally(()=>{running=null;});
    return running;
  }
  return {enabled,kick,
    start(){if(enabled && !stopped && !timer){timer=setInterval(kick,3600000);timer.unref();kick();}},
    async stop(){stopped=true;clearInterval(timer);await running;}};
}
