---
name: Browser navigation checks
description: Avoid stalled confirmations and stale account-state assertions in development browser journeys.
---

Full-document navigation resets page-level test dialog handlers. A previously rendered account screen or form does not prove an asynchronous account refresh has completed. A child's `hidden` property can be false while its parent screen or dialog remains hidden; static page text can appear before JavaScript handlers are ready.

**Why:** Cross-page account journeys stalled on native confirmations or interacted with stale forms when layout checks no longer provided an incidental delay.

**How to apply:** Establish confirmation handling after navigation, set browser-command timeouts, wait for module initialization, and check the active parent screen/dialog as well as the intended control. Do not use layout loops or sleeps as readiness signals. Clean up only the records created by the test. Current sign-in security policy lives in `replit.md`.
