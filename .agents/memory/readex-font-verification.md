---
name: Readex font verification
description: Interpret browser-reported font families correctly when checking the self-hosted brand font.
---

The shipped Readex weights can report internal family names such as “Readex Pro SemiBold” even when the CSS family is “Readex Pro”.

**Why:** Exact equality against the CSS family name falsely rejected the correctly rendered custom webfont during cold-load verification.

**How to apply:** Check that rendered text uses a custom Readex family, allowing its weight-specific subfamily names. Inspect the actual rendered font as well as computed CSS; declaring a font family or loading its files alone does not prove the browser used it for the text.
