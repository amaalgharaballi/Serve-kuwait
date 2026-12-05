# WhatsApp hiring assistant

Built for review in development. **No production publish or real outbound test
message was performed.** The existing signed Telnyx webhook and legacy Meta
webhook remain intact. The agent handles only verified Telnyx `message.received`
events for the configured business number.

## Configuration

- Secret `ANTHROPIC_API_KEY`: direct Anthropic API; never exposed/logged.
- Normal env `WHATSAPP_AGENT_MODE`: `off`, `shadow` (default), `live`.
  Invalid values fail closed to `off`.
- Normal env `WHATSAPP_AGENT_DAILY_CAP`: global Anthropic call cap, default
  `200` per Kuwait calendar day across all chats/instances. Zero disables model
  calls; invalid values fail closed to zero. Failed/ambiguous attempts count.
  At the cap, one durable Slack notice is queued for that day and new automatic
  replies go quiet until midnight. Calls already reserved may finish. Urgent
  safety topics still notify staff/pause the chat, but send no automatic reply.
  The welcome picker and its follow-up question do not consume Anthropic
  calls. One inbound message may use up to five calls (conversation + tool
  steps), so size the cap accordingly.
- Existing `WHATSAPP_CLOUD_ENABLED=true` enables foundation/agent processing.
- Existing `WHATSAPP_SEND_ENABLED=true` is additionally required for live sends.
  If this kill switch is off, even `live` operates draft-only.
- Existing `TELNYX_API_KEY`, `TELNYX_PUBLIC_KEY`, `TELNYX_WHATSAPP_FROM`,
  `TELNYX_MESSAGING_PROFILE_ID`, `SESSION_SECRET` and
  `SLACK_WORKERS_WEBHOOK_URL` retain their current meaning.
- Model: exactly `claude-sonnet-5-5`, without silent model substitution.

The owner can edit `server/whatsapp/agent-prompt.txt`. The model is "Ahmed",
a conversational recruiter persona: it writes each reply itself and may call
four server-defined tools — `search_workers`, `save_request`, `get_request`
and `handoff` — in up to five bounded steps per inbound message. Every tool
input is validated server-side (approved roles/areas/categories, bounded
fields) and every outgoing reply passes a server scrubber that strips
non-servekuwait.com links and phone-number-length digit runs and bounds the
length. Regex safety rails (STOP, human request, anger, payment/visa topics)
run before the model and never depend on it. Context is limited to 24 short
turns; shadow drafts are not fabricated customer-visible conversation turns.
No ad contact fields, private notes, age, nationality or residency fields are
selected for candidate matching or passed to the model. Message text itself is
sent to Anthropic for classification/intake; opaque keyed chat IDs, not phone
numbers, are used in API metadata.

## Behaviour

- New chats with no previous agent reply first receive:
  `Welcome to Serve Kuwait! Reply 1 for English / أرسل ٢ للعربية`.
  Choices include English/Arabic, عربي/العربية, 1/2 and ١/٢. The choice is
  stored privately and remains authoritative even if later messages use the
  other language. Existing conversations are not forced through onboarding.
  Shadow drafts count as logical replies for testing this flow.
- An opening request is retained while waiting for a language and processed
  immediately after selection, using the selection message's fresh inbound
  window. The language token is not treated as job data. Invalid choices
  repeat the picker without discarding the request or consuming unclear
  intent turns. Non-greeting first messages are classified for safety before
  the welcome; intake itself waits for the language choice.
- Payment/visa/complaint/human-request safety topics still bypass onboarding
  and go straight to Ahmad. STOP, takeover, daily caps and hand-off pauses
  always retain precedence.
- Employers supply role, area, salary/range (including negotiable), start date
  and business name. Additional requirements are optional. Volunteered
  nationality/visa needs can be recorded, but visa questions go to a human.
  These attributes are never used to rank/filter workers.
- Repeat employers are recognised through `get_request`: the model sees the
  last saved intake and confirms reuse conversationally ("same salary and area
  as last time?") instead of a yes/no form. It must never silently reuse old
  details for a different role; corrections simply update the request.
- Match replies are written by the model from `search_workers` results only:
  at most three candidates, each with its exact public listing link, other
  areas identified honestly, and businesses directed to servekuwait.com to
  contact them. The scrubber guarantees no foreign links or phone numbers.
- Matches use only live, visible worker ads. Exact roles in the requested area
  come first, then the same role elsewhere (explicitly labelled). Only when
  there are no same-role workers anywhere may a curated close role in the
  same category appear, clearly labelled as related. Barista may fall back to
  café/coffee staff, never juice/dessert staff or an arbitrary café-category ad.
  Explicit EN/AR preset aliases and bilingual/custom titles are supported;
  partial word overlap is not a match. At most three canonical ad links are
  returned, without padding. Missing areas are labelled as unspecified.
  Worker phone numbers are never returned.
- A completed request with no qualifying workers is saved as `open`, with an
  honest EN/AR reply promising a follow-up when a suitable worker joins.
  The same draft queues an Ahmad-tagged sourcing summary in #workers in
  **both** shadow and live modes, without a 24-hour hand-off pause. Provider
  retries cannot create another request/alert for the same inbound ID.
  A match saves `matched`; incomplete intake saves `collecting`. Requests are
  immutable per-inbound snapshots: the latest snapshot per chat is the current
  status. Greetings preserve that status and do not repeat sourcing tags.
  Existing rows remain NULL until a later interaction creates a new snapshot.
  Future sourcing follow-up is a staff task, not a new automated
  business-initiated WhatsApp sender; existing 24-hour/consent rules remain.
- Workers get concise English/Arabic help and a direct link to the existing
  free worker posting flow. Existing posting verification is unchanged.
- Greetings and unclear messages get a natural model-written clarifying
  question without pausing the chat; the prompt instructs a hand-off after two
  messages it cannot understand. Complaints/anger, human requests,
  money/pricing, contracts and visa/residency questions produce an immediate
  regex-forced hand-off mentioning Ahmad in #workers, without consulting the
  model. The model can also hand off itself via the `handoff` tool with its
  own polite close. Hand-offs pause 24 hours. Media messages go to a human.
- A Business-app `message.echo` pauses automation for 12 hours. Echoes/status
  callbacks are never treated as new inbound triggers.
- STOP (and the supported Arabic equivalents) stops automation indefinitely,
  including during a hand-off, and blocks the existing ad-opt-in send helpers.
  Human staff must review a subsequent request to resume; later greetings
  do not silently restore consent.
- Maximum one reply per inbound archive row; fifteen reply reservations per
  chat per **Kuwait calendar day**, including shadow drafts and failed attempts.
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
- Every provider-accepted live reply queues a `sent: ...` monitoring entry
  after its draft is committed as sent. Live pending drafts cannot be claimed
  by Slack before acceptance. Shadow stays `would reply: ...`; suppression is
  `not sent`, and a failed/ambiguous delivery is `delivery unconfirmed`, never
  falsely labelled sent. Repeated send completion cannot requeue a sent alert.

### Owner-approved live rollout

Production uses normal env `WHATSAPP_AGENT_MODE=live` and
`WHATSAPP_AGENT_DAILY_CAP=200`; development still defaults to shadow.
These production settings take effect on the owner's next Republish.
`WHATSAPP_SEND_ENABLED` is owner-managed as a Secret: verify its production
value is exactly `true` in Publishing before republishing. Agent tooling
can confirm Secret existence, not inspect that value. No test recipient
allowlist is enabled: all signed, eligible inbound chats use the same guards.
This authorization does not bypass STOP, human takeover, hand-off pauses,
fifteen replies per chat/day, global 200 calls/day or the 24-hour inbound window.

## Persistence and deployment review

The foundation assistant uses these private tables:

1. `employer_requests`: per-inbound intake snapshots, keeping previous facts
   for the next conversational turn.
2. `whatsapp_agent_chats`: classification/language, durable hand-off pause and
   STOP state. Identity survives signing-secret rotation.
3. `whatsapp_agent_jobs`: durable incoming-message deduplication, claims and
   outcomes. A partial unique index permits only one processing job per chat
   across server instances. Final checks run again after inference.
4. `whatsapp_agent_daily_usage`: one global call-counter row per Kuwait day.
   Atomic row locks serialize reservations, so concurrent instances cannot
   exceed the configured call cap. Cap notifications use a unique archive key.

The clarification/cap update adds only the nullable
`whatsapp_agent_chats.unclear_count integer DEFAULT 0` column (retained but no
longer incremented since the conversational rebuild) and the new
`whatsapp_agent_daily_usage` table. Existing pauses are not automatically
cleared, and no existing messages, ads, accounts or counters are deleted.
The first-chat language update additionally adds the nullable private
`whatsapp_agent_chats.language_onboarding jsonb` column, retaining the awaiting
state, bounded pending request and explicit-choice marker. The selected
language uses the existing `language` column. All additions are development
only until the owner republishes with the supported schema-only review.

The role-first matching update adds only:
`ALTER TABLE employer_requests ADD COLUMN status text;`
It is nullable, with no backfill, default replacement, constraint rewrite or
changes to ads/accounts. Production receives it only through the owner's
schema-only Publish review; never copy development data.

Two foreign keys point from the new tables to the existing message archive,
with cascade cleanup of those dependent new rows. Five new indexes support
identity, pending work and intake lookups. No existing table/column/data was
dropped, renamed, copied or changed to enable the agent. New drafts/sends are
normal data inserts into the existing private archive.

The original agent tables were created in development before owner publication.
The clarification/cap schema additions have been applied only in development.
The original generic Drizzle preview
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

## Private pause reset

`clearAgentPause(pool,{phone,business})` in
`server/whatsapp/agent-admin.js` clears only the selected business/chat's
hand-off pause and unclear count, invalidating old pending/in-flight jobs.
It does not reset global usage, delete history, clear STOP or bypass the
12-hour manual-echo takeover. It has no HTTP endpoint.

In the actual target server environment, an authorised operator can run:

```sh
node scripts/whatsapp-agent-clear-pause.mjs --phone <international-number> --confirm-production
```

The workspace Shell uses the development DB, not the production DB. Do not
copy production credentials into it. Production access through Agent SQL is
read-only; after republishing, the owner can instead run the equivalent
data-only transaction in the production SQL console, replacing both number
placeholders below. This is not a schema migration:

```sql
BEGIN;
UPDATE whatsapp_agent_jobs j
SET status='skipped', reason='admin_pause_cleared',
    claim_token=NULL, finished_at=now()
FROM whatsapp_agent_chats c
WHERE j.chat_key=c.chat_key
  AND c.wa_id='<international-digits-without-plus>'
  AND c.business_number='<business-E164-with-plus>'
  AND j.status IN ('pending','processing');
UPDATE whatsapp_agent_chats
SET paused_until=NULL, pause_source_id=NULL, unclear_count=0, updated_at=now()
WHERE wa_id='<international-digits-without-plus>'
  AND business_number='<business-E164-with-plus>'
RETURNING right(wa_id,4) AS phone_ending, paused_until, unclear_count, stopped;
COMMIT;
```

Do not replay old messages after resetting; ask the tester to send a new
message. Only the owner publishes these changes; do not activate live mode
without separate approval.
