// Private post-commit notification worker. Never delay the Meta acknowledgement
// for Slack, and never log the webhook URL, phone or message.
export function validSlackWebhook(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ["hooks.slack.com","hooks.slack-gov.com"].includes(url.hostname) &&
      !url.username && !url.password && !url.port && !url.search && !url.hash && /^\/services\/[^/]+\/[^/]+\/[^/]+$/.test(url.pathname);
  } catch { return false; }
}
export function slackAlertPayload(row) {
  if(row.type==="agent_notice" && row.direction==="out") {
    const text=String(row.text || "").slice(0,1800);
    const match=row.raw?.agent_notice?.kind==="worker_match";
    return {text:match?"New worker matches an open hiring request":text,mrkdwn:false,unfurl_links:false,unfurl_media:false,
      blocks:[...(match?[{type:"section",text:{type:"mrkdwn",text:"<@U0CKX2WQ5DL> New worker matches an open hiring request"}}]:[]),
        {type:"section",text:{type:"plain_text",text,emoji:false}}]};
  }
  if(row.type==="agent_draft" && row.direction==="out"){
    const handoff=row.raw?.agent?.handoff===true;
    const sourcing=row.raw?.agent?.sourcing===true;
    const workerAd=Boolean(row.raw?.agent?.worker_ad?.id);
    const summary=String(row.raw?.agent?.summary || "").slice(0,600).replace(/[\u0000-\u001f\u007f]/g," ");
    const reply=String(row.text || "").slice(0,1300).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,"");
    const label=row.status==="sent"?"sent":row.raw?.agent?.mode==="shadow"?"would reply":
      row.status==="send_failed"?"delivery unconfirmed":"not sent";
    const body=`WhatsApp · +${row.wa_id}\n${summary}\n${label}: ${reply || "(no automatic reply)"}`;
    return {text:handoff?"WhatsApp hand-off for Ahmad":sourcing?"Open hiring request: candidates needed":workerAd?"Ahmed published a new worker ad":`WhatsApp agent: ${label}`,mrkdwn:false,
      unfurl_links:false,unfurl_media:false,blocks:[
        ...(handoff||sourcing||workerAd?[{type:"section",text:{type:"mrkdwn",text:handoff?"<@U0CKX2WQ5DL> WhatsApp hand-off":sourcing?"<@U0CKX2WQ5DL> Please source candidates for this open hiring request":":new: Ahmed published a new worker ad from WhatsApp"}}]:[]),
        {type:"section",text:{type:"plain_text",text:body,emoji:false}}]};
  }
  const snippet = Array.from(row.text || "").slice(0,100).join("").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,"");
  const text = `WhatsApp · +${row.wa_id}\n${snippet}`;
  return { text, mrkdwn:false, unfurl_links:false, unfurl_media:false,
    blocks:[{type:"section",text:{type:"plain_text",text,emoji:false}}] };
}
export function createSlackAlerts({ enabled, webhookUrl, store, fetchImpl = globalThis.fetch }) {
  let timer, running = null, stopped = false;
  const configured = enabled && validSlackWebhook(webhookUrl);
  async function drain() {
    for (let count=0;count<10 && !stopped;count++) {
      const row = await store.claimAlert();
      if (!row) return;
      let sent=false,retrySeconds=null;
      try {
        const response=await fetchImpl(webhookUrl,{method:"POST",redirect:"error",signal:AbortSignal.timeout(5000),
          headers:{"content-type":"application/json"},body:JSON.stringify(slackAlertPayload(row))});
        sent=response.ok;
        if (!sent && (response.status===429 || response.status>=500)) {
          const after=Number(response.headers?.get("retry-after"));
          retrySeconds=Number.isFinite(after) && after>0 ? Math.min(3600,Math.max(5,Math.ceil(after))) : Math.min(3600,30*2**Math.min(row.slack_attempts,6));
        }
        try { await response.body?.cancel(); } catch {}
      } catch { retrySeconds=60; }
      // A bounded retry schedule. A crash/ambiguous Slack timeout can produce a
      // duplicate alert; never claim exactly-once external delivery.
      if (row.slack_attempts>=8) retrySeconds=null;
      await store.finishAlert(row.id,{sent,retrySeconds});
    }
  }
  function kick() {
    if (!configured || stopped) return;
    if (running) return running;
    running=drain().catch(()=>{console.error("WhatsApp Slack alert processing failed");})
      .finally(()=>{running=null;});
    return running;
  }
  return {
    kick,
    start() {
      if (!configured || stopped || timer) return;
      timer=setInterval(kick,5000);timer.unref();kick();
    },
    async stop() { stopped=true;clearInterval(timer);await running; }
  };
}
