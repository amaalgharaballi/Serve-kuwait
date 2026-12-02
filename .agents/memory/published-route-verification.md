---
name: Published-route verification
description: Keep preview correctness separate from confirmation of a production-only failure.
---

Do not describe a production-only HTTP error as fixed merely because preview tests pass or the current renderer accepts the public production payloads. Confirm the published route itself after the owner republishes.

**Why:** A worker-detail request failed in production while current rendering succeeded with the existing public worker payloads. Logs named only the error class, and comparing the uncommitted diff could not identify which older server source was serving the request.

**How to apply:** Report preview and published results separately. Reproduce server-rendered failures through the full HTTP route under production settings and the canonical host, not only through template functions. Treat republishing and checking the live route as explicit remaining verification, not an assumed fix. Keep the owner's publishing boundary and avoid exposing identities, contact details or codes while diagnosing.
