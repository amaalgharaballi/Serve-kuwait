---
name: Drizzle table-filter sequence safety
description: Table filters do not necessarily isolate unrelated PostgreSQL sequences during schema push.
---

Do not assume a Drizzle table filter limits every proposed database change.
The installed tooling can still propose dropping standalone sequences belonging
to unrelated tables when a filtered schema exports only newly added tables.

**Why:** An additive-only development schema preview included unrelated sequence
drops even though the table filter named only the new feature tables. The
preview was rejected; production must never inherit such a change.

**How to apply:** Read the entire proposed SQL, including sequence operations.
Never force approval based on table filters alone. Keep development changes
strictly scoped, keep the declared schema authoritative, and leave production
schema changes to the supported Publish review. This is separate from the known
CHECK-expression comparison issue.
