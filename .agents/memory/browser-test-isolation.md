---
name: Browser test rate-limit isolation
description: Why isolated browser servers need fresh test-only signing keys with the persistent development database.
---

Give each isolated browser-test server a fresh test-only session signing key rather than inheriting the owner's `SESSION_SECRET`.

**Why:** OTP send events survive test-server shutdown in the development database. Repeated browser journeys otherwise share a loopback IP's hourly sending budget even when every test recipient is unique, causing misleading sign-in failures.

**How to apply:** Generate an ephemeral key only for the child test process, keep delivery providers disabled, and retain the confirmed-development-database guard. Never change the running app's secret, disable real rate limits, or purge other users' counters to make a test pass.
