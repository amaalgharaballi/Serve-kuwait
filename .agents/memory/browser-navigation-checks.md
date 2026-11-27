---
name: Browser navigation checks
description: Avoid stalled confirmations and stale account-state assertions in development browser journeys.
---

Full-document navigation resets page-level test dialog handlers. A still-visible account screen also does not prove an asynchronous account refresh has completed.

**Why:** A cross-page browser journey stalled on a native removal confirmation, and a reduced run then attempted profile editing before a redundant account refresh had finished.

**How to apply:** Establish confirmation handling for each destructive test action, set browser-command timeouts, and wait for fresh navigation or load completion rather than previously visible content. Clean up only the records created by the test.
