# Serve Kuwait

Serve Kuwait is a free, plain-language job board for service jobs in Kuwait. It has no accounts and supports English, Arabic, Urdu, and Filipino.

## Replit app

- `public/` contains the lightweight HTML, CSS, and JavaScript interface.
- `server/index.js` serves the site, private listing APIs, individual ad pages, the sitemap, and the optional WhatsApp webhook.
- `server/schema.js` is the Replit PostgreSQL schema source used by Drizzle and Replit's Publish schema flow.
- `scripts/cleanup.mjs` removes unverified ads older than 24 hours. Expired verified ads stop appearing but retain the existing stored-data retention behavior.
- `scripts/migrate-from-supabase.mjs` performs an owner-authorized, read-only Supabase export and imports all public and private records into the Replit development database.

Run the Replit preview with:

```sh
npm run dev
```

Apply the schema to the development database with:

```sh
npm run db:push
```

Replit Publish manages the production schema. Do not run development schema commands against production.

Run the read-only smoke tests with `npm test`. The optional end-to-end API test creates and removes temporary test listings in development only; set `REPLIT_DEV_DATABASE_OID` to the OID confirmed from Replit's development database before running `npm run test:api`.

## Data migration gate

The Replit API keeps removal tokens and verification codes server-side. Public listing responses include only visible, verified, unexpired ads. The posting API preserves the listing rules, per-number rate limit, reporting threshold, and token-protected removal/status checks.

The data copy must run only after the owner provides `SUPABASE_SERVICE_ROLE_KEY` through Replit Secrets. The import script reads the Supabase tables without changing them, copies ads, reports, the verification setting, and the WhatsApp inbox, then checks exact record counts and contents against the Replit development database. It stops on missing access or mismatches. Never place the service-role key in source files or terminal output.

To run the copy after the schema is ready, set `REPLIT_DEV_DATABASE_OID` to the database OID confirmed from Replit's development database. The script compares that value to the connected database before it reads or writes any listing data:

```sh
REPLIT_DEV_DATABASE_OID=<confirmed-development-database-oid> node scripts/migrate-from-supabase.mjs
```

Keep the Supabase database and Cloudflare Pages deployment intact for rollback. Do not change DNS or retire either provider without the owner's separate approval.

## Scheduled cleanup

Configure a Replit Scheduled Deployment to run `npm run cleanup` hourly (for example, at minute 7). The command is a one-shot job and exits after deleting pending ads older than 24 hours. Replit must apply the schema to the published database before the scheduled deployment is enabled.

## WhatsApp verification

Verification remains governed by `app_settings.require_verification`. The Replit webhook returns not found unless verification is enabled in that setting, `WHATSAPP_ENABLED=true` is explicitly set, and all required owner-provided WhatsApp credentials and the connected business number are configured. Required secret names: `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_TOKEN`, and `WHATSAPP_PHONE_ID`. The configured business number is `WHATSAPP_BUSINESS_NUMBER`. Do not enable verification before the business number and credentials are ready.

## Existing product rules

- Supported languages: English (`en`), Arabic (`ar`), Urdu (`ur`), and Filipino (`tl`).
- Categories and approved job titles are defined in `public/config.js`; translated labels are in `public/i18n.js`.
- Out-of-scope work, fee requests, and personal ID numbers remain rejected.
- Worker listings remain `noindex`; hiring ads include `JobPosting` structured data.
- The sitemap lists only live hiring ads.
- Keep the existing no-account experience and business rules.

The original `supabase/` schema and Cloudflare Pages functions are retained as historical rollback references; the Replit server does not call them.
