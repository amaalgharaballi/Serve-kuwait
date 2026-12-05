import { randomUUID } from "node:crypto";

export function createWhatsAppStore(pool) {
  return {
    async record(events) {
      if (!events.length) return 0;
      const client = await pool.connect();
      try {
        await client.query("begin");
        // A deterministic order prevents deadlocks between overlapping batches.
        const sorted = [...new Map(events.map(event => [event.dedupKey, event])).values()]
          .sort((a, b) => a.dedupKey.localeCompare(b.dedupKey));
        // Preserve all raw statuses, including future Meta values, without
        // changing the existing ledger's four-state database constraint.
        const metadata = sorted.filter(event => event.kind === "incoming" || ["sent","delivered","read","failed"].includes(event.status)).map(event => ({
          dedup_key:event.dedupKey,message_key:event.messageKey,contact_key:event.contactKey,
          phone_key:event.phoneKey,kind:event.kind,status:event.status,message_type:event.messageType,event_at:event.eventAt
        }));
        await client.query(`insert into whatsapp_events
            (dedup_key,message_key,contact_key,phone_key,kind,status,message_type,event_at)
            select dedup_key,message_key,contact_key,phone_key,kind,status,message_type,event_at
            from jsonb_to_recordset($1::jsonb) as e(dedup_key text,message_key text,contact_key text,phone_key text,
              kind text,status text,message_type text,event_at timestamptz)
            order by dedup_key on conflict(dedup_key) do nothing`, [JSON.stringify(metadata)]);
        const messages = sorted.map(event => ({
          event_key:event.archiveKey,direction:event.message.direction,wa_id:event.message.waId,
          message_id:event.message.messageId,type:event.message.type,text:event.message.text,
          status:event.message.status,raw:event.message.raw,
          slack_alert_state:event.kind === "incoming" && event.message.type === "text" && event.message.text !== null ? "pending" : null
        }));
        const result = await client.query(`insert into whatsapp_messages
          (event_key,direction,wa_id,message_id,type,text,status,raw,slack_alert_state)
          select event_key,direction,wa_id,message_id,type,text,status,raw,slack_alert_state
          from jsonb_to_recordset($1::jsonb) as m(event_key text,direction text,wa_id text,message_id text,
            type text,text text,status text,raw jsonb,slack_alert_state text)
          order by event_key on conflict(event_key) do nothing`, [JSON.stringify(messages)]);
        await client.query("commit");
        return result.rowCount;
      } catch (error) {
        await client.query("rollback").catch(() => {});
        throw error;
      } finally { client.release(); }
    },
    async hasOptIn(phone) {
      const result = await pool.query(`select 1 from ads where kind='seeking' and whatsapp=$1
        and whatsapp_opt_in=true and hidden=false and expires_at>now()
        and not exists(select 1 from whatsapp_agent_chats where wa_id=$1 and stopped=true) limit 1`, [phone]);
      return result.rowCount > 0;
    },
    async inboundReplyTarget(id) {
      const result=await pool.query(`select m.wa_id,m.raw from whatsapp_messages m where m.id=$1
        and m.direction='in' and m.status='received'
        and not exists(select 1 from whatsapp_agent_chats c where c.wa_id=m.wa_id and c.stopped=true)`,[id]);
      return result.rows[0] || null;
    },
    async beginOutbound(payload,context) {
      const id = randomUUID();
      const content = payload.whatsapp_message || payload;
      await pool.query(`insert into whatsapp_messages(id,event_key,direction,wa_id,type,text,status,raw)
        values($1,$2,'out',$3,$4,$5,'pending',$6::jsonb)`,
      [id,`outbound:${id}`,payload.to.replace(/^\+/,""),content.type,content.type === "text" ? content.text.body : null,
        JSON.stringify({request:payload,...(context?.inboundId?{agent_inbound_id:context.inboundId}:{})})]);
      return id;
    },
    async finishOutbound(id, status, messageId, extra) {
      await pool.query(`update whatsapp_messages set status=$2,message_id=$3,raw=raw || $4::jsonb
        where id=$1 and direction='out' and event_key=$5`,
      [id,status,messageId,JSON.stringify(extra),`outbound:${id}`]);
    },
    async claimAlert() {
      const result = await pool.query(`with candidate as (
        select id from whatsapp_messages where ((direction='in' and type='text') or (direction='out' and type in ('agent_draft','agent_notice')))
        and (slack_alert_state='pending' or (slack_alert_state='sending' and slack_claimed_at<now()-interval '2 minutes'))
        and not (type='agent_draft' and raw #>> '{agent,mode}'='live' and status='draft' and text is not null)
        and (slack_next_attempt_at is null or slack_next_attempt_at<=now())
        order by created_at,id for update skip locked limit 1
      ) update whatsapp_messages m set slack_alert_state='sending',slack_claimed_at=now(),slack_attempts=m.slack_attempts+1
        from candidate c where m.id=c.id returning m.id,m.wa_id,m.text,m.slack_attempts,m.type,m.direction,m.raw,m.status`);
      return result.rows[0] || null;
    },
    async finishAlert(id, { sent, retrySeconds = null }) {
      await pool.query(`update whatsapp_messages set slack_alert_state=$2,
        slack_sent_at=case when $2='sent' then now() else slack_sent_at end,slack_claimed_at=null,
        slack_next_attempt_at=case when $3::int is null then null else now()+$3::int*interval '1 second' end
        where id=$1 and slack_alert_state='sending'`,
      [id,sent ? "sent" : retrySeconds === null ? "failed" : "pending",retrySeconds]);
    },
    async hasReplyWindow(contactKey, phoneKey, now = new Date()) {
      const result = await pool.query(`select 1 from whatsapp_events
        where contact_key=$1 and phone_key=$2 and kind='incoming'
          and event_at > $3::timestamptz-interval '24 hours' and event_at <= $3::timestamptz
        limit 1`, [contactKey, phoneKey, now]);
      return result.rowCount > 0;
    },
    async deliveryStatus(messageKey, phoneKey) {
      // Confirmed delivery/read cannot regress when older events arrive late.
      const result = await pool.query(`select status,event_at from whatsapp_events
        where message_key=$1 and phone_key=$2 and kind='status'
        order by case status when 'read' then 4 when 'delivered' then 3
          when 'failed' then 2 when 'sent' then 1 else 0 end desc,event_at desc limit 1`,
      [messageKey, phoneKey]);
      return result.rows[0] || null;
    }
  };
}
