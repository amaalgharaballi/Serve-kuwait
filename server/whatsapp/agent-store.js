import { randomUUID } from "node:crypto";
import { agentChatKey, dayStart, HOURS, MAX_AGENT_REPLIES, plainText, requestFields } from "./agent-policy.js";
import { createAgentBudget } from "./agent-budget.js";

export function createAgentStore(pool,{business,secret,now=()=>new Date()}) {
  const budget=createAgentBudget(pool,{now});
  async function ensureChat(client,row) {
    return (await client.query(`insert into whatsapp_agent_chats(chat_key,wa_id,business_number)
      values($1,$2,$3) on conflict(business_number,wa_id)
      do update set wa_id=excluded.wa_id returning chat_key`,[row.chat_key,row.wa_id,business])).rows[0];
  }
  async function check(client,row,{allowOwnHandoff=false}={}) {
    const date=now();
    const chat=(await client.query("select * from whatsapp_agent_chats where chat_key=$1",[row.chat_key])).rows[0];
    if (!chat || chat.stopped) return {reason:"stopped",chat};
    const time=Date.parse(row.raw?.data?.occurred_at);
    if (!Number.isFinite(time) || time<=+date-24*HOURS || time>+date) return {reason:"window_closed",chat};
    if (chat.paused_until && new Date(chat.paused_until)>date &&
        !(allowOwnHandoff && chat.pause_source_id===row.inbound_id)) return {reason:"handoff_pause",chat};
    const echo=await client.query(`select 1 from whatsapp_messages
      where wa_id=$1 and direction='out' and raw #>> '{data,event_type}'='message.echo'
      and ltrim(raw #>> '{data,payload,from,phone_number}','+')=ltrim($2,'+')
      and coalesce((raw #>> '{data,occurred_at}')::timestamptz,created_at)>$3::timestamptz-interval '12 hours'
      limit 1`,[row.wa_id,business,date]);
    if (echo.rowCount) return {reason:"human_takeover",chat};
    const count=(await client.query(`select count(*)::int as n from whatsapp_messages
      where wa_id=$1 and type='agent_draft' and text is not null
      and raw #>> '{agent,business}'=$2 and created_at>=$3 and created_at<$4`,
    [row.wa_id,business,dayStart(date),new Date(+dayStart(date)+24*HOURS)])).rows[0].n;
    return {chat,count};
  }
  return {
    agentBudget:budget.available,
    takeAnthropicCall:budget.take,
    async enqueue() {
      // Only signed, archived Telnyx incoming messages; never echoes, statuses,
      // templates, browser requests or business-initiated jobs.
      const rows=(await pool.query(`select m.id,m.wa_id from whatsapp_messages m
        where m.direction='in' and m.status='received'
        and m.raw #>> '{data,event_type}'='message.received'
        and m.raw #>> '{data,payload,type}'='WHATSAPP'
        and (ltrim(m.raw #>> '{data,payload,to}','+')=ltrim($2,'+')
          or ltrim(m.raw #>> '{data,payload,to,phone_number}','+')=ltrim($2,'+')
          or exists(select 1 from jsonb_array_elements(
            case when jsonb_typeof(m.raw #> '{data,payload,to}')='array'
              then m.raw #> '{data,payload,to}' else '[]'::jsonb end) recipient
            where ltrim(coalesce(recipient->>'phone_number',recipient #>> '{}'),'+')=ltrim($2,'+')))
        and m.created_at>$1::timestamptz-interval '24 hours'
        and not exists(select 1 from whatsapp_agent_jobs j where j.inbound_id=m.id)
        order by m.created_at,m.id limit 50`,[now(),business])).rows;
      for (const row of rows) {
        const chat=await ensureChat(pool,{chat_key:agentChatKey(business,row.wa_id,secret),wa_id:row.wa_id});
        await pool.query(`insert into whatsapp_agent_jobs(inbound_id,chat_key)
          values($1,$2) on conflict(inbound_id) do nothing`,[row.id,chat.chat_key]);
      }
    },
    async claim() {
      // Interrupted work is not retried: an outbound request may already have
      // succeeded. Preserve the draft/archive for human investigation.
      await pool.query(`update whatsapp_agent_jobs set status='failed',reason='interrupted',finished_at=$1
        where status='processing' and claimed_at<$1::timestamptz-interval '2 minutes'
        and chat_key in(select chat_key from whatsapp_agent_chats where business_number=$2)`,[now(),business]);
      const client=await pool.connect();
      try {
        await client.query("begin");
        const row=(await client.query(`select j.inbound_id,j.chat_key,m.wa_id,m.text,m.type,m.raw,m.created_at
          from whatsapp_agent_jobs j join whatsapp_messages m on m.id=j.inbound_id
          join whatsapp_agent_chats c on c.chat_key=j.chat_key
          where j.status='pending' and c.business_number=$1 and not exists(
            select 1 from whatsapp_agent_jobs active where active.chat_key=j.chat_key and active.status='processing')
          order by m.created_at,m.id for update of j skip locked limit 1`,[business])).rows[0];
        if (!row) {await client.query("commit");return null;}
        row.claim_token=randomUUID();
        await client.query(`update whatsapp_agent_jobs set status='processing',claim_token=$2,claimed_at=$3
          where inbound_id=$1`,[row.inbound_id,row.claim_token,now()]);
        await ensureChat(client,row);
        await client.query("commit");
        return row;
      } catch(error) {
        await client.query("rollback").catch(()=>{});
        if (error.code==="23505") return null; // Another instance owns this chat.
        throw error;
      } finally {client.release();}
    },
    async snapshot(row) {
      const state=await check(pool,row);
      if (state.reason) return state;
      const hasAgentReply=(await pool.query(`select exists(select 1 from whatsapp_messages
        where wa_id=$1 and direction='out' and type='agent_draft' and text is not null
        and status in ('shadow','sent') and raw #>> '{agent,business}'=$2) as present`,
      [row.wa_id,business])).rows[0].present;
      const previous=(await pool.query(`select role,category,area,salary_min,salary_max,salary_range_text,
        r.start_date,r.nationality_visa_needs,r.company_name,r.status,
        d.raw #> '{agent,confirmation_fields}' as confirmation_fields from employer_requests r
        left join whatsapp_messages d on d.event_key='agent-draft:' || r.source_message_id::text
        where r.chat_key=$1 order by r.created_at desc,r.id desc limit 1`,[row.chat_key])).rows[0] || {};
      const history=(await pool.query(`select direction,text from whatsapp_messages where wa_id=$1
        and id<>$2 and created_at<=$3 and text is not null and (
          (direction='in' and raw #>> '{data,event_type}'='message.received') or
          (direction='out' and raw #>> '{data,event_type}'='message.echo') or
          (direction='out' and type='text' and status='accepted' and raw #>> '{request,from}'=$4))
        order by created_at desc,id desc limit 24`,[row.wa_id,row.inbound_id,row.created_at,business])).rows.reverse()
        .map(m=>({role:m.direction==="in"?"user":"assistant",content:plainText(m.text,700,false)}));
      return {...state,previous,history,hasAgentReply};
    },
    async workers() {
      // Contact fields, notes, nationality, age and residency are deliberately
      // not selected or used for ranking. Public ad facts the worker chose to
      // publish (experience band, languages, asking salary, transferability
      // and their own description) are passed through for honest pitches.
      return (await pool.query(`select id,kind,hidden,expires_at,created_at,category,job_title,
        title_en,title_ar,(job_title_custom or coalesce(job_title_manual,false)) as job_title_custom,area,
        description,salary,experience_band,languages_spoken,can_transfer
        from ads where kind='seeking' and hidden=false and expires_at>$1
        order by created_at desc,id desc`,[now()])).rows;
    },
    async stop(row) {
      await pool.query(`update whatsapp_agent_chats set stopped=true,updated_at=$2 where chat_key=$1`,
        [row.chat_key,now()]);
    },
    async reserve(row,{reply,decision,request,mode,handoffReason=null,unclearCount=0,onboarding,matchStatus="collecting",matching=null,sourcing=false,workerAd=null,confirmationFields=[]}) {
      const client=await pool.connect();
      try {
        await client.query("begin");
        await client.query("select chat_key from whatsapp_agent_chats where chat_key=$1 for update",[row.chat_key]);
        const state=await check(client,row);
        if (state.reason) {await client.query("commit");return {reason:state.reason};}
        const job=await client.query(`select 1 from whatsapp_agent_jobs where inbound_id=$1
          and claim_token=$2 and status='processing'`,[row.inbound_id,row.claim_token]);
        if (!job.rowCount) {await client.query("commit");return {reason:"claim_lost"};}
        if (state.count>=MAX_AGENT_REPLIES && !handoffReason) {
          await client.query("commit");return {reason:"daily_limit"};
        }
        const draftText=state.count>=MAX_AGENT_REPLIES ? null : reply;
        if (request && decision.classification==="employer") {
          const fields=requestFields.map(key=>request[key]??null);
          await client.query(`insert into employer_requests(source_message_id,chat_key,wa_id,language,
            role,category,area,salary_min,salary_max,salary_range_text,start_date,nationality_visa_needs,company_name,status)
            values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) on conflict(source_message_id) do nothing`,
          [row.inbound_id,row.chat_key,row.wa_id,decision.language,...fields,matchStatus]);
        }
        await client.query(`update whatsapp_agent_chats set classification=$2,language=$3,updated_at=$4,unclear_count=$7,
          language_onboarding=case when $8::boolean then $9::jsonb else language_onboarding end,
          paused_until=case when $5::boolean then $4::timestamptz+interval '24 hours' else paused_until end,
          pause_source_id=case when $5::boolean then $6::uuid else pause_source_id end where chat_key=$1`,
        [row.chat_key,decision.classification,decision.language,now(),!!handoffReason,row.inbound_id,unclearCount,
          onboarding!==undefined,onboarding===undefined?null:JSON.stringify(onboarding)]);
        const id=randomUUID();
        const raw={agent:{inbound_id:row.inbound_id,business,mode,classification:decision.classification,
          language:decision.language,summary:plainText(decision.summary,500),handoff:!!handoffReason,
          reason:handoffReason,request,sourcing,matching,worker_ad:workerAd,confirmation_fields:confirmationFields}};
        const result=await client.query(`insert into whatsapp_messages
          (id,event_key,direction,wa_id,type,text,status,raw,slack_alert_state,created_at)
          values($1,$2,'out',$3,'agent_draft',$4,$5,$6::jsonb,$7,$8)
          on conflict(event_key) do nothing returning id`,
        [id,`agent-draft:${row.inbound_id}`,row.wa_id,draftText,
          mode==="shadow"?"shadow":"draft",JSON.stringify(raw),mode==="shadow"||handoffReason||sourcing||workerAd?"pending":null,now()]);
        await client.query("commit");
        return result.rowCount ? {id,text:draftText,canSend:draftText!==null} : {reason:"duplicate"};
      } catch(error) {await client.query("rollback").catch(()=>{});throw error;}
      finally {client.release();}
    },
    async maySend(row,handoff=false) {
      const state=await check(pool,row,{allowOwnHandoff:handoff});
      if (state.reason) return state.reason;
      const claim=await pool.query(`select 1 from whatsapp_agent_jobs
        where inbound_id=$1 and claim_token=$2 and status='processing'`,[row.inbound_id,row.claim_token]);
      return claim.rowCount ? "" : "claim_lost";
    },
    async finishDraft(id,status,extra={}) {
      await pool.query(`update whatsapp_messages set status=$2,raw=raw || $3::jsonb,
        slack_alert_state=case when $2='sent' and status is distinct from 'sent' then 'pending' else slack_alert_state end
        where id=$1 and type='agent_draft'`,[id,status,JSON.stringify(extra)]);
    },
    async handoffFailure(row,id) {
      const client=await pool.connect();
      try {
        await client.query("begin");
        await client.query(`update whatsapp_agent_chats set paused_until=$2::timestamptz+interval '24 hours',
          pause_source_id=$3,updated_at=$2 where chat_key=$1`,[row.chat_key,now(),row.inbound_id]);
        await client.query(`update whatsapp_messages set status='send_failed',slack_alert_state='pending',
          raw=jsonb_set(raw,'{agent}',(raw->'agent') || $2::jsonb)
          where id=$1 and type='agent_draft'`,[id,JSON.stringify({handoff:true,reason:"send_failed",
            summary:"Agent delivery failed or is uncertain. Human review needed; no retry was attempted."})]);
        await client.query("commit");
      } catch(error) {await client.query("rollback").catch(()=>{});throw error;}
      finally {client.release();}
    },
    async finish(row,status,reason=null) {
      await pool.query(`update whatsapp_agent_jobs set status=$3,reason=$4,finished_at=$5
        where inbound_id=$1 and claim_token=$2 and status='processing'`,
      [row.inbound_id,row.claim_token,status,reason,now()]);
    }
  };
}
