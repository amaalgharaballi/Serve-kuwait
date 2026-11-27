# Serve Kuwait on Replit

## Run and database

The **Start application** workflow runs `npm run dev` on port 5000. The server uses the Replit-managed PostgreSQL database through `DATABASE_URL`.

`server/schema.js` is the Drizzle schema source. Run `npm run db:push` only against the development database. Replit Publish applies production schema changes through its supported schema flow.

Publishing uses Autoscale and starts the same `node server/index.js` server as the workflow; it listens on `PORT`. On startup, the server inserts only the singleton `app_settings` row with `require_verification = false` if it is missing. This does not copy ads or migrate data from Supabase.

## Migration safety

The browser talks only to the same-origin Replit API. It must never receive database credentials, sign-in codes from server responses, private management tokens, or WhatsApp inbox records.

The owner selected **Asia** as the first publishing geography. Replit makes this choice permanent at first publish.

Do not run `scripts/migrate-from-supabase.mjs` until the owner provides the existing Supabase service-role key through Replit Secrets. The script reads source data and writes only to the Replit development database; it reports counts and exact row-match results and leaves Supabase unchanged.

Keep the existing Cloudflare deployment and Supabase data intact until the owner separately approves a domain cutover or provider retirement. Do not publish or change DNS as part of routine code work.

## Scheduled cleanup and accounts

Run `npm run cleanup` as an hourly Replit Scheduled Deployment after the schema is published. It deletes expired OTP, rate-limit, and session records; expired ads are hidden from public reads and retained.

All posters sign in using the same WhatsApp number and one-time-code flow. Workers need no profile. Job posting and access to worker contact details require a business profile. Worker ads are owned by the session's verified international phone number, and job ads by the session's business. Only that owner may edit, renew, or remove an ad; private management links and the inbound WhatsApp ad-confirmation flow have been retired. Public worker listings and pages must never reveal their contact numbers to visitors without a business profile.

WhatsApp authentication templates use `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, optional `WHATSAPP_OTP_TEMPLATE` (default `serve_login`) and `WHATSAPP_OTP_LANG` (default `en`). Production without WhatsApp configured shows sign-in unavailable. The fixed `000000` test shortcut is development-only, requires the normal send-code step, and must stop working whenever a WhatsApp token is configured or the app is published.

Keep the existing four languages, categories, safety rules, OTP rate limits, and public browsing experience. Never send or log WhatsApp credentials.
