#!/usr/bin/env bash
set -euo pipefail
# Development setup only. Production schema is applied by Replit Publish.
if [[ "${NODE_ENV:-}" == "production" || "${REPLIT_DEPLOYMENT:-}" == "1" || "${REPLIT_DEPLOYMENT:-}" == "true" ]]; then
  echo "Post-merge schema setup is development-only." >&2
  exit 1
fi
npm run db:push -- --force
