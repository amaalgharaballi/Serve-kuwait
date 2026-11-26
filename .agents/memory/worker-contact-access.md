---
name: Worker contact access
description: Preserves the public worker-browsing experience while limiting private contact details to established employers.
---

Worker listings are visible to everyone, but their phone numbers and contact redirects are available only to authenticated employers with a saved business profile. Sample listings use fake contact numbers and are excluded from production.

**Why:** The owner revised the earlier rule that hid worker ads and specified that only the contact details require employer login; samples are for development review only.

**How to apply:** Keep listing descriptions public, gate phone fields in every server response and ad page, and require the same employer session on contact redirects. Keep the sample-data switch disabled in production and exclude samples from search indexing.
