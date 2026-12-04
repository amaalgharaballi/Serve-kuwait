# WhatsApp foundation — Telnyx and legacy Meta

This is private server infrastructure, not a chatbot, campaign or sign-in change.
Email remains the only visible login. No webhook verifies an ad/account, no
automatic WhatsApp reply exists, and there is no public send/archive/status API.
Do not route authentication codes through this message-archiving sender.

Before database-backed WhatsApp tests, pause the main preview workflow if it
has real Slack delivery configured; restart it after fixture cleanup. Its
separate worker could otherwise claim synthetic pending alerts even when the
test child has Slack disabled. Unit tests use fake stores and need no database.

## Configuration

| Secret / setting | Purpose |
| --- | --- |
| `WHATSAPP_TOKEN` | Meta bearer access token, required for sending |
| `TELNYX_API_KEY` | Telnyx sending bearer key (Secret, never logged/archived) |
| `TELNYX_PUBLIC_KEY` | Non-secret normal env var: base64-encoded raw Ed25519 public key, exactly 32 bytes |
| `TELNYX_WHATSAPP_FROM` | Non-secret normal env var: approved coexistence business number in E.164 |
| `TELNYX_MESSAGING_PROFILE_ID` | Non-secret normal env var: existing messaging profile UUID; needed for sending from another carrier's number |
| `WHATSAPP_PHONE_NUMBER_ID` | Exact Meta sending/webhook phone-number ID |
| `WHATSAPP_VERIFY_TOKEN` | Owner-chosen webhook verification secret |
| `META_APP_SECRET` | Meta app secret for raw-body HMAC verification |
| `SLACK_WORKERS_WEBHOOK_URL` | Incoming Slack webhook already bound to private #workers |
| `WHATSAPP_CLOUD_ENABLED` | Foundation activation; defaults `false` |
| `WHATSAPP_SEND_ENABLED` | Separate permission for potentially paid sends; defaults `false` |

Add secret values yourself in server Secrets; never paste values into chat,
source, client code, logs or screenshots. No values are needed for mock tests.
`WHATSAPP_APP_SECRET` is **not** the configured name; use `META_APP_SECRET`.
Any Telnyx setting selects the Telnyx sender; incomplete configuration fails
closed and never silently falls back to Meta. With no Telnyx settings, legacy
Meta sending uses **Graph API v25.0**, independently of the OTP `GRAPH_VERSION`.
`WHATSAPP_LOGIN_ENABLED` remains false and independent of these settings.

Missing configuration fails closed without taking down the site. Missing verify
token gives GET 403; missing app secret/phone ID gives POST 503; sending with
missing configuration returns a safe unavailable error. Receiving does not need
an access token because it authenticates Meta using the app secret.
Missing/invalid Slack configuration leaves notifications pending.

Flags default off; deployment activation belongs to the owner. Tests use
synthetic signing keys and mocked WhatsApp/Slack providers. Never send a real
test message, change DNS, or publish without separate authorization.

## Telnyx webhook and coexistence

**POST `/api/whatsapp/telnyx`** is a second exact-path CSRF exception, protected
by Ed25519 instead of browser cookies. The Meta endpoint remains unchanged.
Verify `telnyx-signature-ed25519` (canonical 64-byte base64 signature) against
the exact `telnyx-timestamp|raw-body` bytes and `TELNYX_PUBLIC_KEY`. Reject
timestamps outside a five-minute window, including excessive future skew.
Invalid signature: 401; invalid JSON: 400; unsupported content type: 415;
oversized body: 413; missing verification settings: 503; foundation off: 404.

Temporary diagnostics emit one structured `telnyx_webhook_rejected` line per
rejection, with only the fixed route, HTTP status and an allowlisted reason.
Reasons distinguish missing/malformed headers, non-second timestamps, expired
or future timestamps, invalid configured public keys and signature mismatch.
A 32-byte key can still belong to the wrong signing identity: compare the
account's public key exactly and case-sensitively, including lookalike characters.
No header values, keys, bodies, identities or exception text are logged.
Set normal env `TELNYX_WEBHOOK_DIAGNOSTICS=false` to disable after diagnosis.
The cryptographic input is the unchanged timestamp header, an ASCII `|`, then
the exact Buffer bytes collected from the request stream before `JSON.parse`.

Accept only `WHATSAPP` messaging events for `TELNYX_WHATSAPP_FROM`.
`message.received` is inbound and deduplicated by the Telnyx message ID
(`data.payload.id`), not the delivery/event ID. Archive text, media and raw
event JSON, but queue Slack only for text. `message.echo` is outbound and
neither alerts Slack nor opens the API's 24-hour customer-service window.
Outbound status events archive their raw statuses; supported canonical states
also enter the existing metadata ledger. Legacy table/checks are unchanged.
Unknown channels/events or mismatched business numbers are acknowledged but
ignored. Never create accounts, verify ads, auto-reply or fetch inbound media.

The webhook commits the private archive/queue before its 200 acknowledgement;
Slack runs separately, never delaying acknowledgement. Unique archive keys
survive API-key rotation. Telnyx metadata/window fingerprints use the stable
`SESSION_SECRET` (with API-key fallback for isolated server integrations).
Archive and queue tables are reused: **no database schema migration is needed**.

References verified for this implementation:
- https://developers.telnyx.com/docs/messaging/whatsapp/send-messages
- https://developers.telnyx.com/docs/messaging/whatsapp/coexistence/webhooks
- https://developers.telnyx.com/docs/development/api-fundamentals/webhooks/receiving-webhooks

## Exact webhook

**`/api/whatsapp/webhook`**

- GET: require `hub.mode=subscribe` and an exact constant-time verify-token
  match, return only `hub.challenge` as plain text with 200; otherwise 403.
- POST: check `X-Hub-Signature-256` against HMAC-SHA256 of the exact raw bytes,
  using `META_APP_SECRET`, with a timing-safe comparison. Invalid signature: 401.
  Only after verification parse JSON and store messages/status events.
- Enforce a 4 MiB body cap and 1,000-update/event cap. Process only the configured
  phone ID; ignore unrelated event objects/phone IDs. Future status values are
  archived without changing the existing four-state status projection.
- Respond 200 after one atomic bulk-storage transaction commits. Storage failure
  returns 503 so Meta can retry. Slack is never awaited on the HTTP request.
- The old `/api/webhooks/whatsapp` path is not a webhook/CSRF exception.

The exact endpoint uses mandatory HMAC instead of browser CSRF. All other
mutations retain CSRF/same-origin checks. Security headers and no-store/noindex
remain active. Responses never return message content, phones or credentials.

## Private storage

New `whatsapp_messages` fields:

- `id`, `direction` (`in` / `out`), `wa_id` (international phone), `message_id`,
  `type`, `text`, `status`, `raw` JSONB, `created_at`.
- `event_key`: unique deterministic identity for webhook deduplication.
- `slack_alert_state`, `slack_attempts`, `slack_next_attempt_at`,
  `slack_claimed_at`, `slack_sent_at`: durable notification delivery state.

Each incoming message and each status update has its own row. `raw` preserves
that original message/status object; it is not the entire batch repeated on
each row. Text is retained exactly. Status events have direction `out`, type
`status`, and the recipient in `wa_id`. Non-text messages are archived too.

Webhook retries do not duplicate archive rows or pending alerts, including
after a restart or Meta app-secret rotation. Incoming identities use
phone/message ID; status identities additionally include status/timestamp.
Unique indexes and ordered bulk inserts handle concurrent deliveries.

The existing `whatsapp_events` table is retained unchanged as the hashed
reply-window/delivery projection. Read/delivered do not regress when older
status events arrive late. Its existing 30-day metadata retention continues.
The new raw archive has **no automatic deletion** in this change.

The raw archive intentionally contains personal data by the owner's request;
it is never served by public APIs, ad pages, account pages or browser bundles.
Keep provider credentials/headers out of it and all message content out of
stdout/stderr. Any future archive viewer, retention/deletion policy or broader
sharing needs a separate privacy review.

## #workers Slack alerts

Only inbound **text** rows queue an alert: the phone and the first 100 Unicode
characters. The URL's existing Slack configuration chooses #workers; the app
does not override the destination channel or use another Slack connection.

Plain-text blocks and disabled unfurling prevent incoming `@channel`/links from
becoming mentions or previews. Only HTTPS Slack webhook hosts are allowed;
redirects are forbidden. Alerts have no credential/provider-response logging.

A background worker claims queued rows atomically using SKIP LOCKED, posts
outside the webhook request, and records delivery. It resumes pending/stale
claims on startup. Network/429/5xx failures use bounded backoff, up to eight
attempts; permanent failures become failed. Slack timeouts/crashes after
delivery can cause a duplicate alert—external exactly-once is not claimed.
An unconfigured Slack webhook does not discard queued alerts or fail ingestion.

## Private send helpers

```js
const { sendWhatsApp, sendWhatsAppTemplate } = whatsappCloud;
await sendWhatsApp(to, text);
await sendWhatsAppTemplate(to, templateName, lang, params);
```

These methods require both switches and a live, visible worker ad with explicit
`whatsapp_opt_in=true` for the destination. They do not infer job-notification
consent from an inbound message or an unverified contact entry. Free-form text
also requires a signed incoming message within the preceding 24 hours.

`params` accepts an array of strings/numbers (converted to body text parameters),
Body parameter objects, or full header/body/button components. Meta must
have approved the template and exact language. Text is limited to 4,096 UTF-16
units (also 4,096 UTF-8 bytes for Telnyx) and recipients use the site's supported international phone validation.

Telnyx requests POST only to `https://api.telnyx.com/v2/messages/whatsapp`:
`{from: TELNYX_WHATSAPP_FROM, to: "+<international-digits>",
whatsapp_message: {type, text|template}}`. Template language contains
`{code, policy:"deterministic"}`. Acceptance reads `data.id`.
When `TELNYX_MESSAGING_PROFILE_ID` is set, include it as `messaging_profile_id`
in the request (required by Telnyx for a number from another carrier). The
owner's existing profile was verified read-only against the number's `profile_id`
and its matching webhook URL. No messaging-profile/provider settings are changed.

Legacy Meta requests POST only to:
`https://graph.facebook.com/v25.0/{WHATSAPP_PHONE_NUMBER_ID}/messages`
with the bearer token in a server-only header, redirects disabled and a
ten-second timeout. No public test/send endpoint exists.

Outbound attempts are archived before sending; acceptance stores the message ID
and response. Safe failures are marked failed or unknown. Credentials/headers
are never archived. There are **no automatic provider retries**: a timeout may mean
delivery already succeeded. Success returns acceptance/message ID only.

## Worker consent and schema safety

Only the contact step gains an optional, unticked checkbox:

- EN: “Serve Kuwait can message me on WhatsApp about jobs that match my profile”
- AR: “أوافق أن تتواصل معي Serve Kuwait عبر واتساب بخصوص وظائف تناسب ملفي”

New nullable columns: `ads.whatsapp_opt_in boolean DEFAULT false`,
`ads.whatsapp_opt_in_at timestamptz`. No data backfill/update opts old ads in.
The timestamp is server-generated, preserved for unchanged consent/contact,
and cleared on withdrawal. Older clients omitting the field preserve existing
consent only for an unchanged contact. Owner editing restores the checkbox;
public ad responses never include consent fields.

Schema changes are additive only: this new table/indexes/checks and two
nullable columns. Keep all existing tables/columns/constraints/data. No
startup/build DDL or custom production migration is used. Do not copy the dev
database. No production queries or writes are needed for this development task.

## Tests

After confirming the development database identity:

```sh
npm run db:push -- --force
REPLIT_DEV_DATABASE_OID=<confirmed-development-oid> npm run test:whatsapp
WHATSAPP_CLOUD_ENABLED=false SLACK_WORKERS_WEBHOOK_URL= REPLIT_DEV_DATABASE_OID=<confirmed-development-oid> npm run test:api
WHATSAPP_CLOUD_ENABLED=false SLACK_WORKERS_WEBHOOK_URL= REPLIT_DEV_DATABASE_OID=<confirmed-development-oid> npm run test:ui
```

WhatsApp/Slack fetches are mocked. The HTTP test uses fake credentials, disables
live Slack explicitly and isolates outbound/queue SQL in a transaction-local
temporary archive table. All other fixtures are scoped and removed.
API/browser checks cover default-off consent, server time, preservation,
withdrawal, private-only fields and the EN/AR checkbox without changing posting.
Real provider delivery remains untested until the owner configures and approves it.
