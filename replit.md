# Serve Kuwait on Replit

## Run

Click **Run** to start the **Start application** workflow, or run `npm run dev`.
The server listens on `0.0.0.0:5000` for the Replit preview.
Install dependencies with `npm ci` when setting up a fresh checkout.
Node.js 22 is configured in `.replit`.

Wrangler runs the existing Cloudflare Pages site without changing its stack:
- `public/`: plain HTML, CSS, and JavaScript; no frontend build step.
- `functions/`: ad detail pages at `/a/<id>` and `/sitemap.xml`.
- `supabase/`: existing database schema and separately hosted WhatsApp webhook.

## Existing services

The production site keeps the Supabase URL and public publishable key in
`public/config.js` and the Pages functions. Only `servekuwait.com` and
`www.servekuwait.com` may connect to Supabase. Replit and other preview hosts use
sample ads, and posting, reporting, or removing an ad stays local to that browser.
The ad detail function returns not-found and the sitemap lists only the home page
on preview hosts, so neither route reads production listings there. No development
database setup is required for manual preview testing; do not edit the production
Supabase values to enable it.

The WhatsApp verification number is empty in the imported configuration;
verification remains disabled as described in the README. Running the preview
does not deploy the Supabase webhook or change Cloudflare production hosting.

Keep the existing structure, database, language support, and product scope in
`README.md`. Do not replace Supabase or migrate the frontend for setup work.
