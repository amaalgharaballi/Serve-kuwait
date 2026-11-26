---
name: International phone validation
description: Keeps phone normalization consistent for employer OTP and worker and job contacts across the supported country list.
---

Employer OTP, business contacts, worker ads, and job ads use the same explicitly supported country calling codes and exact national lengths. Store the canonical full international number as digits without a plus sign. Worker ads remain accountless; employer job ads require a verified business session.

**Why:** The owner explicitly expanded phone inputs and OTP delivery beyond Kuwait while requiring full international numbers everywhere.

**How to apply:** Keep the browser country list, server validation, database checks, WhatsApp destinations, and rate-limit keys aligned. Validate exact lengths server-side and only allow job contacts from the logged-in business profile.
