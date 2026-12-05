# WhatsApp hiring assistant

Built for review in development. **No production publish or real outbound test
message was performed.** The existing signed Telnyx webhook and legacy Meta
webhook remain intact. The agent handles only verified Telnyx `message.received`
events for the configured business number.

## Configuration

- Secret `ANTHROPIC_API_KEY`: direct Anthropic API; never exposed/logged.
- Normal env `WHATSAPP_AGENT_MODE`: `off`, `shadow` (default), `live`.
  Invalid values fail closed to `off`.
- Existing `WHATSAPP_CLOUD_ENABLED=true` enables foundation/agent processing.
- Existing `WHATSAPP_SEND_ENABLED=true` is additionally required for live sends.
  If this kill switch is off, even `live` operates draft-only.
- Existing `TELNYX_API_KEY`, `TELNYX_PUBLIC_KEY`, `TELNYX_WHATSAPP_FROM`,
  `TELNYX_MESSAGING_PROFILE_ID`, `SESSION_SECRET` and
  `SLACK_WORKERS_WEBHOOK_URL` retain their current meaning.
- Model: exactly `claude-sonnet-5-5`, without silent model substitution.

The owner can edit `server/whatsapp/agent-prompt.txt`. The model classifies intent
and extracts structured intake. Server-controlled English/Arabic text supplies
the replies, so an untrusted message cannot make it answer general questions,
publish ads, call tools or expose contacts. Context is limited to eight short
turns; shadow drafts are not fabricated customer-visible conversation turns.
No ad contact fields, private notes, age, nationality or residency fields are
selected for candidate matching or passed to the model. Message text itself is
sent to Anthropic for classification/intake; opaque keyed chat IDs, not phone
numbers, are used in API metadata.

## Behaviour

- Employers supply role, area, salary/range (including negotiable), start date
  and business name. Additional requirements are optional. Volunteered
  nationality/visa needs can be recorded, but visa questions go to a human.
  These attributes are never used to rank/filter workers.
- Matches use only live, visible worker ads, ranked by professional role,
  category and area. At most three canonical ad links are returned; fewer
  are returned when fewer qualify. Worker phone numbers are never returned.
- Workers get concise English/Arabic help and a direct link to the existing
  free worker posting flow. Existing posting verification is unchanged.
- Uncertainty, complaints/anger, human requests, money/pricing, contracts and
  visa/residency questions produce a hand-off mentioning Ahmad in #workers.
  The chat pauses for 24 hours. Unknown/media messages also go to a human.
- A Business-app `message.echo` pauses automation for 12 hours. Echoes/status
  callbacks are never treated as new inbound triggers.
- STOP (and the supported Arabic equivalents) stops automation indefinitely,
  including during a hand-off, and blocks the existing ad-opt-in send helpers.
  Human staff must review a subsequent request to resume; later greetings
  do not silently restore consent.
- Maximum one reply per inbound archive row; ten reply reservations per chat
  per **Kuwait calendar day**, including shadow drafts and failed attempts.
  Counting conservatively also bounds model usage. No retry of interrupted
  work or ambiguous outbound sends.
- Free-form API replies require a verified incoming message less than 24 hours
  old and the existing signed-event reply window. The server-only
  `sendInboundReply(inboundId,text)` derives the recipient from that stored
  message. This is the narrow incoming-first consent path for employers and
  workers without an opted-in worker ad; ordinary `sendWhatsApp` and template
  sends still require their existing stored ad opt-in. There is no public send
  endpoint, agent template sending or business-initiated agent messaging.
- Shadow drafts and hand-offs use the existing durable Slack queue.
  Summaries/drafts are plain-text Slack blocks; only the fixed Ahmad mention
  is rendered as Slack markup. Provider errors/bodies are never logged.

## Persistence and deployment review

Only these **three new private tables** are added:

1. `employer_requests`: per-inbound intake snapshots, keeping previous facts
   for the next conversational turn.
2. `whatsapp_agent_chats`: classification/language, durable hand-off pause and
   STOP state. Identity survives signing-secret rotation.
3. `whatsapp_agent_jobs`: durable incoming-message deduplication, claims and
   outcomes. A partial unique index permits only one processing job per chat
   across server instances. Final checks run again after inference.

Two foreign keys point from the new tables to the existing message archive,
with cascade cleanup of those dependent new rows. Five new indexes support
identity, pending work and intake lookups. No existing table/column/data was
dropped, renamed, copied or changed to enable the agent. New drafts/sends are
normal data inserts into the existing private archive.

These tables were created **only in development**. The generic Drizzle preview
included unrelated equivalent default rewrites; a filtered preview also tried
to remove unrelated sequences. Neither preview was approved/executed. Only the
reviewed three-table additions were applied to development; existing defaults
were verified unchanged. `server/schema.js` remains the source of truth.
Production schema changes belong to the owner's later Replit Publish review,
with no development-data copy. There is no startup/build-time DDL.

Missing agent tables/providers fail closed without taking down the site or
breaking webhook archiving. A missing/failed Anthropic provider yields a
human-review draft when the archive/state tables are available.

The five-second worker runs inside the active application process and is
kicked after webhook commit. Work is durable through restarts. Already archived
matching inbound messages from the last 24 hours may be queued; older events
cannot generate replies. Autoscale does not promise a permanently awake
background worker: the next webhook/active process resumes pending work.

## Verification

Stop the normal preview worker before DB-backed tests so it cannot claim
synthetic Slack drafts. Use only the confirmed development database:

```sh
REPLIT_DEV_DATABASE_OID=<confirmed-development-oid> npm run test:whatsapp-agent
REPLIT_DEV_DATABASE_OID=<confirmed-development-oid> npm run test:whatsapp
```

The unit suite mocks Anthropic and Telnyx; the DB suite uses synthetic contacts,
private fixtures, a mocked Anthropic client, mocked Telnyx and scoped mocked
Slack delivery. It checks durable dedup/claims, live/shadow, intake/matches,
the daily limit across workers, 12/24-hour gates, takeover during inference,
STOP, Slack hand-offs and existing-default preservation. It deletes only its
own fixtures. No real Anthropic generations, WhatsApp sends or Slack alerts
are used by these tests.

Do not set `live` or publish until the owner reviews and explicitly says go.
