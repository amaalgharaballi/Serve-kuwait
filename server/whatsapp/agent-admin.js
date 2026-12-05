// Private operator helper. Never expose this through HTTP or clear STOP here.
export async function clearAgentPause(pool,{phone,business,now=new Date()}) {
  const waId=String(phone || "").replace(/^\+/,"");
  if(!/^[1-9]\d{5,14}$/.test(waId) || !/^\+[1-9]\d{5,14}$/.test(business || ""))
    throw Error("invalid_chat_identity");
  const client=await pool.connect();
  try {
    await client.query("begin");
    const before=(await client.query(`select chat_key,paused_until,stopped,unclear_count
      from whatsapp_agent_chats where wa_id=$1 and business_number=$2`,[waId,business])).rows[0];
    if(!before){await client.query("commit");return {found:false};}
    // Invalidate old pending/in-flight work. It must not restore the pause or
    // replay stale messages after the administrator has reset this chat.
    await client.query(`update whatsapp_agent_jobs set status='skipped',reason='admin_pause_cleared',
      finished_at=$2,claim_token=null where chat_key=$1 and status in ('pending','processing')`,
    [before.chat_key,now]);
    await client.query("select chat_key from whatsapp_agent_chats where chat_key=$1 for update",[before.chat_key]);
    await client.query(`update whatsapp_agent_chats set paused_until=null,pause_source_id=null,
      unclear_count=0,updated_at=$2 where chat_key=$1`,[before.chat_key,now]);
    await client.query("commit");
    return {found:true,hadPause:!!before.paused_until,stopped:before.stopped,unclearCount:0};
  } catch(error){await client.query("rollback").catch(()=>{});throw error;}
  finally{client.release();}
}
