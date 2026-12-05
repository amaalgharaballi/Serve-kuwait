# Serve Kuwait

A free, bilingual service-job board for people already in Kuwait. English and Arabic are enabled; Arabic uses a right-to-left layout. Urdu and Filipino translations are retained but disabled. Set `ENABLE_EXTRA_LANGUAGES=true` in `public/config.js` and restart to restore both with one setting. Disabled language links and saved preferences fall back to English. Signed-in account actions are employer-focused; employers need a business profile to post jobs or contact workers. Workers post through a short guided flow with the existing inline code verification.

## Replit setup

- **Start application** runs `npm run dev` (`node server/index.js`), listening on `0.0.0.0` and `PORT` (default 5000).
- Autoscale publishing runs that same Node server. Do not add a separate static-site deployment.
- `public/`: vanilla browser interface and self-hosted Readex Pro fonts.
- `server/`: same-origin API, accounts, moderation, public HTML pages and cleanup.
- `server/schema.js`: Drizzle schema for Replit PostgreSQL.

Use Replit Secrets for credentials. Never put secret values in files, client JavaScript, URLs or logs.

| Secret | Purpose |
| --- | --- |
| `DATABASE_URL` | Replit-managed PostgreSQL connection; supplied by the database service |
| `SESSION_SECRET` | Required long random secret for sessions, CSRF, OTP hashes and moderation/rate-limit hashes; keep stable |
| `RESEND_API_KEY` | Resend transactional-email API key |
| `EMAIL_FROM` | Sender on a domain already verified in Resend, e.g. `Serve Kuwait <login@servekuwait.com>` |
| `ADMIN_IDS` | Comma-, semicolon- or newline-separated verified login emails and/or full international phone numbers |
| `WHATSAPP_TOKEN` | Meta Cloud API access token; add when Meta approves delivery |
| `WHATSAPP_PHONE_NUMBER_ID` | Meta sending phone-number ID |
| `WHATSAPP_VERIFY_TOKEN` | Owner-chosen Meta webhook verification secret |
| `META_APP_SECRET` | Meta app secret for raw-body webhook signatures |
| `SLACK_WORKERS_WEBHOOK_URL` | Existing private #workers Slack incoming webhook |
| `TELNYX_API_KEY` | Server-only Telnyx bearer API key for WhatsApp sending |
| `WHATSAPP_OTP_TEMPLATE` | Optional approved authentication-template name; default `serve_login` |
| `WHATSAPP_OTP_LANG` | Optional approved template language; default `en` |

The sender domain must already be approved by the email provider before real email can be delivered. This project does not change DNS or configure the provider. There is no dependency on an interactive Resend integration connection.

The existing lowercase `resend_api_key` Secret is also supported; `RESEND_API_KEY` takes precedence if both are present. Either name disables the email development shortcut. Successful provider acceptance is logged with a timestamp and HTTP status only, never the recipient, key or code.

Email is the only visible sign-in/verification method. `WHATSAPP_LOGIN_ENABLED` defaults to `false`: phone OTP login/linking is hidden and rejected by the server even with provider credentials or development test codes. All WhatsApp OTP code and phone fields are retained; set this one setting to `true` and restart to restore them after Meta approval. WhatsApp ad/business contact numbers and existing phone-account sessions are unchanged. Phone-only accounts are not automatically merged with unrelated email accounts. Missing email credentials make email sign-in unavailable in production; the server remains up. Codes are six digits, hashed, valid for five minutes, single-use and invalidated after five wrong attempts. Each identity can request one per minute and five per hour; all methods share a 20-per-IP hourly limit.

### Development-only settings

- `DEV_FIXED_OTP`: defaults on in development. `000000` works only after requesting a code, only when that method's provider token/key is absent. A WhatsApp token disables its shortcut immediately; a Resend key disables the email shortcut immediately. Production refuses both shortcuts even if this setting is on.
- Sample listings are retired. No sample catalog or seeder is shipped, and `SAMPLE_DATA` no longer enables anything. Startup and scheduled cleanup empty only the dedicated `sample_jobs` table; real `ads`, accounts and businesses are not deleted or changed. Retired sample pages return 404. Republish to apply this data-only cleanup to the live database. No new schema change is needed.
- `GRAPH_VERSION`: archived OTP sender API version, default `v27.0`; the new foundation is fixed at `v25.0`.
- `PORT`: managed server port; defaults to 5000 locally.

## WhatsApp foundation — Telnyx with legacy Meta support

The optional WhatsApp hiring assistant is documented in
[`docs/whatsapp-agent.md`](docs/whatsapp-agent.md). It uses
`ANTHROPIC_API_KEY` with `claude-sonnet-5-5` and defaults to
`WHATSAPP_AGENT_MODE=shadow`: drafts appear privately in #workers, without
WhatsApp sends. `off|shadow|live` are supported; live still requires the
existing send kill switch. `WHATSAPP_AGENT_DAILY_CAP` defaults to 200 model
calls globally per Kuwait day, with one Slack cap notice. First unclear
messages get a friendly clarification; only a second consecutive unclear
message pauses the chat. New chats first get a bilingual language picker;
the opening request is saved and resumed after selection, and the chosen
language persists. Safety hand-offs bypass the picker. Private storage
changes are additive-only.

Hiring matches are role-first: local exact roles, then the same role elsewhere,
then explicitly labelled curated related roles only if no exact role exists.
No category-only padding; at most three ads. No match saves an open request
and tags Ahmad for sourcing in Slack, including live mode, without pausing
the conversation. See `docs/whatsapp-agent.md` for the nullable request-status
schema addition and the unchanged consent/window restrictions.

New roles confirm any proposed reused hiring details before matching. Live
reply monitoring in #workers says `sent: ...` only after provider acceptance;
shadow drafts still say `would reply: ...`. For the approved production launch,
use production env `WHATSAPP_AGENT_MODE=live`, daily cap `200`, and verify the
production `WHATSAPP_SEND_ENABLED` Secret is `true`, then Republish.
Development remains shadow; automated tests never call real providers.
Run `npm run test:whatsapp-agent` against a confirmed development DB, with
the preview worker stopped. Publishing/live activation needs owner review.

The server-only foundation is documented in [docs/whatsapp-cloud.md](docs/whatsapp-cloud.md).
It retains the signed Meta `/api/whatsapp/webhook` endpoint, a private deduplicated
`whatsapp_messages` archive (including phone/text/raw JSON), queued #workers
Slack alerts and guarded text/template send helpers. Telnyx settings select
`POST https://api.telnyx.com/v2/messages/whatsapp` for sending; Meta Graph
**v25.0** remains available only when no Telnyx settings are configured.
Both `WHATSAPP_CLOUD_ENABLED`
and `WHATSAPP_SEND_ENABLED` default off; email-only sign-in is unchanged.
New server secrets for later activation are `META_APP_SECRET`,
`WHATSAPP_VERIFY_TOKEN` and `SLACK_WORKERS_WEBHOOK_URL`, alongside the existing Meta token/phone ID. Development
tests use mocks only: `REPLIT_DEV_DATABASE_OID=<confirmed-development-database-oid> npm run test:whatsapp`.

The Telnyx messaging-profile webhook is
`https://servekuwait.com/api/whatsapp/telnyx` (POST only). Normal environment
variables `TELNYX_PUBLIC_KEY` (canonical base64, exactly 32 decoded bytes) and
`TELNYX_WHATSAPP_FROM` (the approved business number in E.164) are non-secret;
`TELNYX_MESSAGING_PROFILE_ID` identifies the existing messaging profile and
is included in send requests, including for a number from another carrier.
the API key stays in Secrets. Ed25519 verifies the original bytes with
`telnyx-timestamp|body`; timestamps more than five minutes old or in the future
are refused. Only `message.received` WhatsApp text queues a #workers alert.
Business-app `message.echo` and delivery/status events are archived silently.
Signed inbound events alone establish the API reply window; manual echoes do
not. The existing archive/ledger support this integration without any schema
change, and all existing data is retained. Telnyx configuration never silently
falls back to Meta if its API key is missing. See the detailed specification
for safety gates and mocked tests.
The optional worker checkbox stores `ads.whatsapp_opt_in` (nullable, default
false) and server-generated `ads.whatsapp_opt_in_at`. Existing ads stay opted
out. No other worker fields or sign-in flows changed. Existing `whatsapp_events`
data/table remain intact. The new archive table and two nullable columns are
development-only schema changes until the owner reviews and republishes.

## Database and publishing

```sh
npm run dev
npm run db:push
```

Run `db:push` only against the development database. Replit Publish applies its supported development-to-production **schema diff**. No startup/build-time DDL or custom production schema migration is used. Startup inserts the `app_settings` singleton (`require_verification=false`) if absent, removes retired fictional rows from the samples-only table, and classifies legacy bilingual text. It never copies development data. Do not choose overwrite-production-data when publishing. The development-only post-merge script applies schema changes noninteractively.

The retired provider functions, webhook confirmation flow, private management links and migration script are gone. No data is copied from Supabase; no remote Supabase/Cloudflare deployment or data has been changed. Publishing and any domain/DNS cutover remain the owner's decision.

## Ownership and contact privacy

Manual worker job titles stay in their chosen category and retain their exact wording. The `ads.job_title_custom` column (default `false`) distinguishes manual titles from presets, including when editing. The development schema includes this additive field and its validation constraint; Publish carries that schema change to production without replacing ads or changing their IDs/links.

Custom titles and notes support optional manual English/Arabic versions in `title_en`, `title_ar`, `note_en`, and `note_ar`. There is no AI translation, integration, or AI-credit use. Public cards, ad pages, account lists and business pages choose the viewer's version, then fall back to the sole available version or legacy text. Posting/editing validates both versions and preserves ad IDs. Publish adds these four nullable columns; startup performs a repeat-safe data-only classification of existing text by Arabic script without changing original text or replacing supplied versions.

Accounts have immutable IDs and verified email and/or phone identities. Ads and businesses belong to an account, not merely to a contact number. Email users must enter a supported international WhatsApp contact in their ad/business profile. Such contacts stay internally unverified until that account verifies the matching phone by code.

Signed-in email users can explicitly verify/link a phone. A link challenge is bound to their active session; an unverified contact is never sufficient to claim another account. Conflicting already-owned identities are rejected without silently merging accounts. Worker phone numbers and contact redirects require an employer account with a business profile. Public job contacts remain public.

Owners can edit, renew or remove their own ads. Account deletion removes its sessions, ads, reports/stats for those ads, and business page. Minimal hashed block/rate-limit records may remain for abuse prevention. Admin authorization uses only **verified** identities in `ADMIN_IDS`, never unverified contact fields.

## Worker posting

The Jobs-tab worker invitation opens three steps: choose a category/job tile, add a name and optional experience/language details, then enter a supported international WhatsApp number and preview the ad. The country prefix defaults to Kuwait. Notes, age, area, salary and residency details are optional; supplied values still undergo the usual safety checks. Workers must explicitly confirm that they are already in Kuwait.

Publishing still requires the existing inline sign-in code and creates a real account/session; workers do **not** need a business profile. The contact number is not automatically verified when signing in by email. Delivery uses the existing email fallback, provider availability, rate limits and development-only test-code rules. The new flow does not grant access to other workers' contact details.

Experience bands and spoken languages are stored as optional structured ad fields and remain editable. Spoken-language choices do not enable additional interface languages. Skipped answers stay empty rather than becoming invented profile information. The success screen shares only the public ad URL, never a contact number, session or management token.

## Expiry and moderation

Ads run for 30 days. Every public listing, detail, contact and sitemap query excludes expired or hidden ads; expired ads remain in the owner's account for renewal.

Cleanup runs at startup and hourly while an Autoscale instance is active. It removes expired/used codes, expired sessions and rate-limit events older than two hours; database locking prevents duplicate concurrent cleanup. An idle Autoscale instance need not stay awake: reads still enforce expiry immediately and cleanup runs on its next startup. To run the same one-shot cleanup manually:

```sh
npm run cleanup
```

`/admin` is unlinked and noindex. Only allowlisted authenticated accounts can read moderation data or change it. Three distinct reports hide an ad. Duplicate reports from the same IP do not inflate the count, and reporting is rate limited. Admins can hide, restore, delete, block and unblock identities. Restore resets reports but does not renew an expired ad.

## Security and public pages

All browser mutations, including sign-in and reporting, require a signed-cookie CSRF token and same-origin checks. The exact Meta webhook endpoint instead requires raw-body HMAC authentication, never browser cookies. The browser gets its CSRF token from `/api/account/me`; cookies are Secure, HttpOnly and SameSite=Lax. OTPs and provider responses are never logged. Server errors are generic and logs contain only error classifications.

Every response has CSP, nosniff, a referrer policy, HSTS and a permissions policy. Production forbids framing; development allows only Replit preview embedding. Scripts, styles and fonts are self-hosted. HTML/API responses are not shared-cacheable; fonts and versioned assets have long immutable caching.

Canonical and social URLs use `https://servekuwait.com`. Home, live job and business pages have metadata; workers/admin are noindex and retired sample pages return 404. `/sitemap.xml` lists live job ads, business pages, home and `/privacy`; `/robots.txt` points to it. Preview responses are noindex. Privacy/terms and friendly error pages follow the enabled languages.

## In-page confirmations

Ad/account removal and admin hide/delete/block/unblock actions use the shared asynchronous, branded confirmation dialog. Cancel and Escape never send a mutation. Controls stay protected against repeated clicks while requests are pending, failures show inline feedback, and focus returns to a usable control or screen region. Never restore native `confirm`, `alert` or `prompt` calls; the smoke test checks shipped JavaScript for them. Server ownership, admin and CSRF checks remain authoritative.

## Tests

```sh
npm test
npm run test:fonts
npm run test:brand
npm run test:browse
npm run test:worker-titles
npm run test:ad-arabic
npm run test:bilingual
npm run test:languages
REPLIT_DEV_DATABASE_OID=<confirmed-development-database-oid> npm run test:api
REPLIT_DEV_DATABASE_OID=<confirmed-development-database-oid> npm run test:samples
REPLIT_DEV_DATABASE_OID=<confirmed-development-database-oid> npm run test:launch
REPLIT_DEV_DATABASE_OID=<confirmed-development-database-oid> npm run test:ui
REPLIT_DEV_DATABASE_OID=<confirmed-development-database-oid> npm run test:hiring
REPLIT_DEV_DATABASE_OID=<confirmed-development-database-oid> npm run test:ad-pages
REPLIT_DEV_DATABASE_OID=<confirmed-development-database-oid> npm run test:launch-ui
```

Database-writing tests refuse to run unless the connected database matches the confirmed development OID. They create uniquely named test records and remove only their own fixtures. Delivery tests mock Meta/Resend and do not send paid messages. Real-provider delivery still needs owner credentials and approval.

`test:brand` checks the running development preview (or `TEST_BASE_URL`) without API mutations. It covers ticket layout, category chips/search, bilingual headings, shared trust/footer bands, contrast, reduced motion and public pages at 375px and desktop. Account/browser journeys run isolated development servers with delivery credentials disabled; their enabled-language checks also verify the shared brand system on forms, dialogs and management screens. `test:languages` verifies legacy locale fallbacks, retained dictionaries and restoration through the single language setting.
