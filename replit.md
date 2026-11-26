# Serve Kuwait on Replit

## Run and database

The **Start application** workflow runs `npm run dev` on port 5000. The server uses the Replit-managed PostgreSQL database through `DATABASE_URL`.

`server/schema.js` is the Drizzle schema source. Run `npm run db:push` only against the development database. Replit Publish applies production schema changes through its supported schema flow.

Publishing uses Autoscale and starts the same `node server/index.js` server as the workflow; it listens on `PORT`. On startup, the server inserts only the singleton `app_settings` row with `require_verification = false` if it is missing. This does not copy ads or migrate data from Supabase.

## Migration safety

The browser talks only to the same-origin Replit API. It must never receive database credentials, removal tokens from other listings, verification codes from other listings, or WhatsApp inbox records.

The owner selected **Asia** as the first publishing geography. Replit makes this choice permanent at first publish.

Do not run `scripts/migrate-from-supabase.mjs` until the owner provides the existing Supabase service-role key through Replit Secrets. The script reads source data and writes only to the Replit development database; it reports counts and exact row-match results and leaves Supabase unchanged.

Keep the existing Cloudflare deployment and Supabase data intact until the owner separately approves a domain cutover or provider retirement. Do not publish or change DNS as part of routine code work.

## Scheduled and WhatsApp behavior

Run `npm run cleanup` as an hourly Replit Scheduled Deployment after the schema is published. It deletes unverified ads older than 24 hours and expired employer OTP, rate-limit, and session records; verified expired ads are hidden from reads and retained as before.

WhatsApp verification remains off unless `app_settings.require_verification` is true and the owner explicitly configures `WHATSAPP_ENABLED=true`, all WhatsApp secrets, and `WHATSAPP_BUSINESS_NUMBER`. Never enable it or invent credentials.

Keep the existing four languages, categories, safety rules, and no-account user experience.
