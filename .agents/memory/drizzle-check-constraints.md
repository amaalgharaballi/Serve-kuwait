---
name: Drizzle check constraint updates
description: Development schema push may ignore changed expressions when a check constraint keeps the same name.
---

When changing a check constraint's expression, verify the installed definition rather than trusting a successful schema push.

**Why:** The project's Drizzle push applied other schema changes but silently retained the old check expression under the same name. Giving the changed constraint a new descriptive name caused the development schema push to drop the obsolete constraint and create the intended one.

**How to apply:** Inspect `pg_get_constraintdef` after a development schema update involving checks. If the old expression remains, rename the changed check in the schema source and use the supported development schema push. Production schema changes must still go through the owner's Publish flow, never startup DDL.
