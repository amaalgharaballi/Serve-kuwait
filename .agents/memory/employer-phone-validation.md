---
name: Employer contact-number validation
description: Keeps employer OTP phone rules aligned with hiring-ad contacts without widening worker validation.
---

Only an employer phone verified through WhatsApp OTP may use any eight-digit Kuwait number for a hiring-ad contact. Worker posts keep the existing first-digit restriction.

**Why:** The product requires employer numbers in the form +965 followed by eight digits while preserving the existing worker-ad validation rules; verified WhatsApp possession provides the employer-specific check.

**How to apply:** Keep the exception server-side and tied to a verified employer session. Do not broaden anonymous or worker contact-number validation.
