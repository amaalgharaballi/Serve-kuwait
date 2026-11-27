---
name: Development OTP shortcut
description: Keeps the test-only employer login code unavailable to published deployments and WhatsApp-configured environments.
---

The fixed employer OTP `000000` is available only in development when `WHATSAPP_TOKEN` is absent. It is enabled by default there and can be disabled with `DEV_FIXED_OTP=off`. Production must reject it regardless of setting, and setting the WhatsApp token disables it immediately; incomplete WhatsApp configuration fails closed.

**Why:** The owner requested a no-cost test path while WhatsApp is not configured, with an explicit boundary preventing that shortcut from reaching production or replacing real WhatsApp codes.

**How to apply:** Preserve the production check independently of the setting, store only the OTP hash, keep the normal rate limits/session/profile flow, and show the hint only when the server reports the shortcut is active.
