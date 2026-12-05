# Serve Kuwait on Replit

## Run, publish and database

The **Start application** workflow runs `npm run dev` (`node server/index.js`) on `0.0.0.0` and `PORT` (default 5000). Autoscale starts the same Node server. Leave it running after changes.

Use Replit-managed PostgreSQL via `DATABASE_URL`. `server/schema.js` is the Drizzle schema source. Run `npm run db:push` only against development; Replit Publish applies the supported schema diff to production. Never add startup/build-time DDL or a custom production migration. Startup only inserts the missing `app_settings` singleton with `require_verification=false`.

The owner selected **Asia** for first-publish geography; this choice becomes permanent at first publish. **Do not publish or change DNS/custom domains without the owner's separate approval.** Canonical URLs are `https://servekuwait.com`.

## Provider retirement and safety

Unused Supabase, Cloudflare Pages and Netlify code has been retired from the repository. Do not restore the old private-link or inbound WhatsApp ad-confirmation paths. No Supabase data migration is wanted. Leave remote provider deployments and data untouched; repo cleanup is not permission to retire remote services or change DNS.

The browser talks only to the same-origin API. Never expose database credentials, provider tokens, OTP hashes, sign-in codes in server responses, other users' session tokens or management secrets. Never log personal data, codes or provider response bodies. Dev hints may show the explicit fixed test code, never real generated codes.

## Accounts, ownership and rules

The owner says: “Signing in is for businesses (employers) only — workers don't sign in.” The signed-in presentation must therefore be employer-focused: the home CTA on both tabs and the My account/My ads primary button say “Post a job opening” / “نشر فرصة عمل”; empty states describe posting a first job opening to find workers. Do not change the existing worker listing creation/inline-verification flow as part of this CTA rule. Employers still need a business profile before posting a job or viewing worker contact details. Worker ads themselves remain public; public APIs, ad HTML and contact redirects must not reveal their number without an authenticated employer profile.

Accounts own ads/businesses by immutable account ID. Verified email/phone identities are separate from an ad/profile's WhatsApp contact. Email users must supply a supported international contact number; entering one does not verify it or claim someone else's account. Explicit phone linking requires its code and the same active account session. Reject conflicting identities without silent merging.

Only the owner may edit/renew/remove ads or delete the account. Deletion cascades through its business page, ads, sessions and ad reports/stats. Admin access is limited to verified session identities in `ADMIN_IDS`; an unverified contact must never grant admin rights. Blocks prevent posting, edits and renewals, but not signing in to remove one's data.

Only English and Arabic are enabled for now, with Arabic RTL. Keep Urdu and Filipino translation dictionaries unused, not deleted. `ENABLE_EXTRA_LANGUAGES` in `public/config.js` is the single setting to restore them. Disabled `ur`/`tl`/`fil` links and saved preferences fall back to English, not 404. Keep supported phone countries/lengths, approved categories/job titles, scope, no-fee/no-ID validation, 30-day ad duration and per-number posting limits. Keep field-specific localized errors and focus the first invalid field. Account management belongs on full screens; dialogs are for short sign-in/profile tasks.

Fixed ad labels, shared card defaults and ad-page metadata follow the viewer's language, not the ad's original language. Arabic pages must not add an English preset-title subtitle. Keep deliberate bilingual branding. Poster-written text is not a fixed label: do not translate it by dictionary replacement. The owner chose “I write both languages”: no AI integration or AI credits for translation. Offer optional manually entered English/Arabic titles and notes, use the viewer's version with a single-version fallback, and classify existing text by Arabic script without translating it.

## Employer posting

The employer form has no worker “About you” section. Its business identity is a read-only summary linked to the full account screen; business name and WhatsApp contact remain server-controlled. Job location is optional, defaults to the business area, and may differ for a branch. Never overwrite an explicitly selected job location with the profile's area.

Use category/job choices consistent with the worker flow, including “Something else…” in every category, manual English/Arabic titles (2–40 characters), and optional second-language details. Job details and any supplied second-language version require 10–800 characters; salary is optional. Mark required fields, show all field errors together in the selected language, focus the first, and keep employer confirmations bilingual. Publish/Cancel must not cover content. Editing preserves the ad ID/link and selected branch.

Keep the existing production custom-title CHECK unchanged. The nullable manual-title flag extends its legacy storage representation so both ad kinds support custom titles without a constraint replacement. The API still checks category/preset membership, custom-title length, scope, no fees, IDs and ownership.

## Worker posting

Many workers use cheap phones, may have limited English and are posting for the first time. Keep worker posting lightweight and reassuring: a bilingual Jobs-tab invitation, three short steps with large category/job tiles and tap-friendly controls, a real preview and a celebratory free/no-fees reminder. Keep “Post a job opening” primary for signed-in businesses.

Every worker job category ends with “Something else…” and a manual title field. Keep the chosen category and save both manually supplied versions verbatim; display the matching language or the sole available version. Persist the custom-title marker: never infer it from dictionary membership, because later preset additions must not change an existing manual title. Apply the existing length, scope, no-fee and ID-number rules to both versions. Editing updates the existing ad and preserves its link. Preserve legacy job_title/description compatibility; startup may perform an idempotent data-only classification into the four bilingual columns after Publish applies the schema, never startup DDL.

Worker experience and spoken-language choices are optional ad details, not interface languages. Age, area, salary, residency details and the short note are optional too; never invent answers or filler text for skipped fields. Validate anything supplied, including the existing 18–75 age range, approved job scope, no fees/no civil IDs and supported international phone lengths. Keep explicit confirmation that the worker is already in Kuwait. Preserve inline code verification/session creation and the current email/WhatsApp availability rules; this redesign does not remove worker verification or employer contact gating.

## Account presentation

The home page defaults to Workers first, with Jobs second, in English and Arabic. Explicit ad and tab links override the default; do not change posting or contact permissions when changing the entry view.

Jobs shows only business job openings; Workers shows only people looking for work. Counts follow the selected tab, category and search. Background refreshes must not reopen an old ad or change tabs; Back/Forward must restore the selected tab.

Both tabs show the compact worker and business posting cards to everyone, signed in or out. Hiring leads on Workers; worker posting leads on Jobs. Stack on phones, use two equal columns on desktop, and keep account management in the header.

The owner retired sample jobs and their Sample badges/fictional-opening notices. Never seed or serve sample listings, including unlabelled fictional workers. An empty Jobs tab says “No job openings yet. Hiring? Post one free.” / “لا توجد وظائف حالياً. تبي توظف؟ أعلن مجاناً.” with the job-posting button.

Expanded public ads stay within one continuous ticket, with matching header/body edges and inner padding, a dashed separator, and wrapping metadata/actions. Never put the expanded copy in a narrower nested card.

My account/My business stay full screens, with a short blue identity hero and a sand “Post a job opening” action. Group contact/profile details into aligned icon rows and keep verification notices within that card. Show job-management actions visibly rather than hiding Edit/Remove behind an ellipsis; retain renewal. Keep logout quiet and separate account deletion into a danger zone with an in-page confirmation, never a browser-blocking popup.

All dialogs use centered viewport overlays rather than bottom sheets, with compact panels and internal scrolling. Keep them centered in the visible area when the mobile keyboard opens; posting/account screens remain full-page.

Verification badges must describe actual verified identities. An email login does not verify the entered business WhatsApp contact, and a different verified phone must not give that contact a verified badge. Accounts without a business profile must not be presented as if they already have one.

## Secrets and sign-in delivery

Owner-managed secrets (names only): `SESSION_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, `ADMIN_IDS`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, optional `WHATSAPP_OTP_TEMPLATE` (default `serve_login`) and `WHATSAPP_OTP_LANG` (default `en`). Replit supplies `DATABASE_URL`. Required sender/provider approval is the owner's external setup; do not block implementation waiting for credentials.

Email is the only visible authentication/verification method while Meta is not live. `WHATSAPP_LOGIN_ENABLED` defaults to `false`; hide phone OTP selectors, switches and verification prompts and reject phone OTP requests/verifications server-side. Retain that code and the phone-country/number controls so this one flag can restore the method later. Never hide WhatsApp contact fields on ads/businesses or invalidate existing phone-account sessions. Missing credentials show delivery unavailable in production, without crashing the app. OTPs are six digits, hashed, five-minute expiry, single-use, max five wrong attempts. Sends: one per identity per 60 seconds, five/hour, 20/IP/hour shared between methods. Normalize emails lowercase and phone numbers to supported international digits.

`DEV_FIXED_OTP` defaults on in development only and still requires requesting a code. `000000` is refused in production regardless of settings. A WhatsApp token disables the phone shortcut; a Resend key disables the email shortcut. Never fall back to logging real codes.

Sample jobs are permanently retired; `SAMPLE_DATA` cannot restore them. Startup and hourly cleanup may delete only the dedicated `sample_jobs` rows. Never identify real listings/accounts for deletion by a name containing “Sample”; do not alter real ads, workers, businesses or accounts. Keep the empty legacy table in the schema to avoid an unnecessary schema drop. The data-only retirement runs on the live database after the owner republishes; never run startup DDL.

## Cleanup, security and presentation

### WhatsApp Cloud API foundation

Telnyx is now the owner's selected WhatsApp provider, with the number remaining
in the WhatsApp Business app via coexistence. The exact POST
`/api/whatsapp/telnyx` verifies raw-body Ed25519 using the normal non-secret
`TELNYX_PUBLIC_KEY` env var (32 decoded bytes) and a five-minute timestamp
window. `TELNYX_WHATSAPP_FROM` is also a normal env var; `TELNYX_API_KEY` stays
secret. Include the existing `TELNYX_MESSAGING_PROFILE_ID` in send requests
for this external-carrier number; it is a normal env var, not a secret. Any
Telnyx setting selects Telnyx send helpers with no silent Meta
fallback. The legacy Meta webhook below must keep working independently.
Temporary Telnyx rejection diagnostics log only fixed reason/status/route
identifiers, never header values, payloads or identities. Disable with normal
env `TELNYX_WEBHOOK_DIAGNOSTICS=false` after diagnosing the real signature
failure. Verification uses Unix seconds and raw Buffer bytes before JSON parsing.
Archive only matching WhatsApp messages for the configured business number,
deduplicating incoming messages by Telnyx message ID. Queue Slack only for
inbound text; Business-app echoes and delivery/status updates are stored
silently. Echoes must not open the 24-hour API reply window. Reuse existing
archive, queue and ledger tables with no schema changes. Keep consent and
`WHATSAPP_SEND_ENABLED` enforced; never send real test messages. Production
publishing requires the owner's separate final action and must never be
reported as completed without deployment evidence.

The server-only foundation is separate from sign-in and the retired ad-confirmation webhook. Keep `WHATSAPP_LOGIN_ENABLED=false`. `WHATSAPP_CLOUD_ENABLED` and `WHATSAPP_SEND_ENABLED` independently default false. Automatic replies are permitted only through the explicitly approved hiring assistant below. Never send real test messages, create accounts or verify ads from incoming messages.

### WhatsApp hiring assistant

Use the owner's direct `ANTHROPIC_API_KEY` with exactly `claude-sonnet-5-5`.
`WHATSAPP_AGENT_MODE=off|shadow|live` defaults to shadow; live additionally
requires the existing send kill switch. Do not publish or activate live without
the owner's separate go. Tests use mocked providers only. Keep the editable
prompt in `server/whatsapp/agent-prompt.txt`; see `docs/whatsapp-agent.md`.

The owner approved going live for all eligible production chats on 2026-12-05.
Use production-only normal env `WHATSAPP_AGENT_MODE=live` and cap 200;
development stays shadow. The owner must verify the production sending Secret
is true and Republish; approval to activate the mode is not permission to send
real test messages. Preserve all STOP/takeover/hand-off/window/daily guards.
The agent is a conversational recruiter persona ("Ahmed"): the model writes
each reply and uses the server tools `search_workers`, `save_request`,
`get_request` and `handoff` (≤5 bounded steps per inbound). Tool inputs are
validated server-side and replies pass a scrubber (servekuwait.com links only,
no phone-length digit runs). Repeat employers are confirmed conversationally
through `get_request`; never silently reuse details for a different role.
Sent replies go to Slack as `sent: ...` only after provider acceptance.
Never claim a live pending draft, suppressed reply or uncertain failure was
sent; shadow remains `would reply`. Keep this monitoring durable/idempotent.

Collect employer requirements conversationally and privately, and match only
public live worker role/category/area data. Never expose worker
phones or rank by nationality/visa/protected traits. Do not create/edit ads
from chat. Replies stay short and only about Serve Kuwait hiring. Angry,
human/payment/pricing/contract/visa messages are regex-forced to Ahmad in
#workers without the model and pause 24 hours; the model hands off via its
`handoff` tool for anything else it cannot safely answer; manual Business-app echoes suppress replies for 12 hours.
STOP persists indefinitely and blocks later ad-opt-in sends too.

Worker matching is strict: same role in the same area, then the same role
elsewhere with explicit area labels. Only if no same-role worker exists may
curated closely related roles in the same category appear, labelled related.
Category membership or overlapping title words alone never qualify; barista
must not match juice/dessert staff. Return at most three, never pad. Match
known EN/AR role aliases and explicit custom titles; do not rank protected
traits. Do not limit a mixed-role candidate pool before selecting exact roles.
Unmatched completed requests stay open and queue an Ahmad-tagged sourcing
summary in both shadow/live, without pausing the chat. The latest immutable
request snapshot per chat determines current status; greetings preserve it.
Use only a nullable `employer_requests.status` addition; old rows stay NULL.
This is staff sourcing, not permission for automated outbound follow-up
outside the signed inbound window or any change to consent protections.

After language onboarding, greetings, names/introductions, "hi", "test" and first unclear messages get a
friendly EN/AR clarification, not an immediate hand-off. Only two consecutive
unclear messages cause that hand-off; clear intent resets the persistent
`unclear_count`. Immediate safety hand-offs above are unchanged. A bare name
such as Ahmad is not by itself a request for a human.

New chats (no earlier agent reply) first get the short bilingual welcome:
“Welcome to Serve Kuwait! Reply 1 for English / أرسل ٢ للعربية”.
Accept English, Arabic, عربي, 1/2 and ١/٢. Persist the explicit language choice
per chat; later text in the other language must not silently switch it.
Retain an opening hiring/worker request while asking for language and resume
it immediately after selection. Language-picker replies are not job facts or
unclear-intent turns. Existing conversations are not forced back through
onboarding; shadow drafts count as logical replies during shadow testing.
Immediate safety hand-offs, STOP, human takeover and caps override onboarding.
Keep its state private in nullable `language_onboarding` JSONB; no public
endpoint or changes to ad/account records.

`WHATSAPP_AGENT_DAILY_CAP` defaults to 200 Anthropic call reservations per Kuwait
day globally across chats/instances. Reserve atomically before every model
call, including optional extraction on safety hand-offs. Invalid cap values
fail closed to zero; failed attempts count. At the cap, queue one durable Slack
notice and quiet new automatic replies until midnight; urgent human hand-offs
still notify staff without sending an automatic reply. Never send a real
test message or call the real model in automated tests.

The private `clearAgentPause` helper/operator script may clear a specifically
authorised chat's hand-off pause/count and invalidate stale jobs. It must not
clear STOP, global usage or manual-echo takeover. There is no public endpoint.
The workspace Shell is development, not a way to run production data fixes.

Only signed stored incoming messages may trigger replies in the 24-hour
customer-service window. The server-only inbound reply helper is the narrow
incoming-first consent exception; ordinary text/template helpers retain ad
opt-in checks. Enforce one reply per inbound and ten draft/send reservations
per chat per Kuwait day, including shadow drafts. Never retry ambiguous sends.
Archive drafts/sends privately, and use plain-text Slack blocks except for the
fixed Ahmad mention. Keep queues durable and serialize each chat across
instances; recheck takeover/window gates after inference.

Only new private `employer_requests`, `whatsapp_agent_chats`,
`whatsapp_agent_jobs`, `whatsapp_agent_daily_usage` tables/indexes/foreign keys
and nullable chat `unclear_count` / `language_onboarding` and request `status` columns are added. No startup DDL,
existing-schema rewrites or production data copy. Do not force a Drizzle
preview that proposes unrelated drops/default changes; production changes
belong to the owner's supported Publish schema review.

The exact legacy `/api/whatsapp/webhook` endpoint uses Meta raw-body HMAC instead of browser CSRF; the exact Telnyx path above uses Ed25519. All other mutations retain existing CSRF checks. Verify Meta with `META_APP_SECRET`, use the separate `WHATSAPP_VERIFY_TOKEN` for GET challenges, enforce payload limits and configured phone ID, and acknowledge only after commit. Do not expose webhook data or send/status methods through public APIs.

The owner's detailed specification explicitly permits storing phone/text/raw incoming messages and status events in private `whatsapp_messages`, plus a phone + first-100-character alert to the private #workers Slack webhook (`SLACK_WORKERS_WEBHOOK_URL`). These are not public APIs or stdout logs. Never print secrets, codes or personal data to server logs. Queue Slack after commit, escape mentions using plain-text blocks, deduplicate retries and leave alerts pending when Slack is unconfigured. Preserve the old `whatsapp_events` table/data; it holds separate hashed window/status metadata and retains its existing 30-day cleanup. Do not purge the new message archive automatically.

The retained Meta path uses Graph API v25.0 and env names `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `META_APP_SECRET`. Telnyx sending uses `POST https://api.telnyx.com/v2/messages/whatsapp`. Private `sendWhatsApp`/`sendWhatsAppTemplate` helpers archive outbound attempts/results and require a current, visible opted-in worker ad. Free-form text additionally requires a signed-event 24-hour reply window. Templates require Meta approval. Do not route authentication-code delivery through the message archive. Redact errors and never auto-retry potentially paid sends.

Only add the unticked, optional EN/AR worker WhatsApp job-alert consent checkbox; keep the rest of the form unchanged. Its nullable columns are `whatsapp_opt_in` (default false) and `whatsapp_opt_in_at` (server time, null when false). Existing ads stay false; missing fields from an older client preserve consent only when the contact is unchanged. Do not expose consent through public listings. The new archive table/columns/indexes are additive only; never rename/drop existing schema or update existing ads to opt them in. See `docs/whatsapp-cloud.md`; tests use a confirmed development DB and fake providers only. No real test sends/Slack alerts or DNS work are authorised; publishing and production changes require the owner's separate approval.

Before database-backed WhatsApp tests, stop any preview worker configured with
real Slack delivery and restart after fixture cleanup. Test-child mocks alone
do not prevent another server sharing the development DB from claiming its
synthetic pending alerts. Never run these tests on production.

Cleanup runs at startup/hourly in active server instances and uses a database lock. Expired ads are excluded on every public read, retained for owner renewal; expired/used codes, expired sessions and old rate-limit events are purged. `npm run cleanup` runs the same one-shot job.

All browser mutations require CSRF and same-origin checks; the exact Meta webhook instead requires raw-body HMAC as documented above. Cookies are Secure/HttpOnly/SameSite=Lax. Every response has CSP, nosniff, referrer policy and HSTS. Production frame-ancestors is none; development permits Replit preview embedding. Keep assets self-hosted, no remote Google Fonts dependency. Use immutable caching only for fonts/versioned assets and no shared caching for account/HTML/API responses.

Preserve gulf blue `#0E4C92`, gulf-wave `#2A64A8`, sand `#F2B33D`, ink `#14213D`, muted `#5A6478`, warm page `#F7F5F0`, white, Dome S and the Readex Pro brand stack. Ship only 400/500/600, font-display swap, no faux bold. All server HTML needs shared CSS, Latin font preloads, plus Arabic preloads for Arabic/Urdu. Keep home/ad/business social metadata, canonical URLs, privacy footer links, branded errors, worker/sample/admin noindex and current sitemap/robots rules.

The owner chose the Instagram launch identity: salary-first noticeboard tickets, bilingual English/Arabic headings, dome-wave bands, a blue hero and yellow worker-trust strip. Preserve enabled languages and RTL. Sand is for worker-trust strips/warnings, the hero worker accent and the existing Dome S mark; green is for WhatsApp. Pattern/success animations must respect reduced motion. Keep area secondary; do not add a live-volume line until the site has real volume.

The owner likes the moving bands but wants exactly one alternating up/down row in the Dome S rhythm, not two rows: 36px on phones and 44px on desktop, with matching alignment under the header and at the footer.

## Verification

### Production database changes

Production contains live ads and accounts. Publishing changes must be additive only: new nullable columns or new tables. Never drop, truncate or rename existing production tables/columns, change existing production checks, or copy development data into production. Inspect the actual development-to-production SQL diff before telling the owner to approve it. Production schema changes belong only to the owner's Publish flow.

Keep `ads_custom_job_title_check` exactly as installed in production. `job_title_custom` is its legacy storage flag; nullable `job_title_manual` extends custom-title support without replacing that check. All API and public-page reads expose their logical OR under the existing `job_title_custom` API name; a missing/null new flag is false, and an existing true legacy flag always stays effective. New writes derive both flags server-side; title length and category validation remain enforced. Do not migrate existing rows to populate the new flag.

Retain the `sample_jobs` table in the schema. Fictional rows are retired by app logic in that dedicated table, never by dropping a table/column and never by deleting ads/accounts/businesses based on a name containing “Sample”.

See README for secrets/settings and test commands. `npm test` and `npm run test:fonts` are smoke/font checks; `npm run test:languages` checks enabled locales, legacy-link fallbacks and single-setting restoration. API, launch and browser tests require `REPLIT_DEV_DATABASE_OID` matching the confirmed development database, clean up only their unique fixtures, and mock provider delivery. Check 375px/desktop in all enabled languages for changed screens. Never claim real WhatsApp/email delivery was tested without configured providers.
