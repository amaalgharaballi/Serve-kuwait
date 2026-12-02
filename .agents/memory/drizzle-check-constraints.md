---
name: Drizzle check constraint updates
description: Development schema push may ignore changed expressions when a check constraint keeps the same name.
---

When changing a check constraint's expression, verify the installed definition rather than trusting a successful schema push.

**Why:** The project's Drizzle push silently retained an edited check expression under the same name. Giving the check a new name did replace it in development, but Publish then proposed dropping/recreating production's existing check and flagged the migration as non-backwards-compatible. The owner requires additive-only production changes to protect live ads.

**How to apply:** Inspect `pg_get_constraintdef` rather than trusting a successful schema push. Renaming a check is a drop/recreate operation in the publishing diff, not an additive change. Follow the production-change policy in `replit.md`: preserve installed production checks and use compatible application storage plus nullable additions when necessary. Inspect the actual publishing diff before recommending approval. Production schema changes still belong only to the owner's Publish flow.
