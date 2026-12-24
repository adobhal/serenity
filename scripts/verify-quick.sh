#!/usr/bin/env bash
# Fast local/CI verification (no Playwright e2e). Matches most of GitHub Actions CI minus build + e2e.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

export DATABASE_URL="${DATABASE_URL:-postgres://whrep:whrep@localhost:5432/whrep}"
export SESSION_SECRET="${SESSION_SECRET:-dev-only-change-in-production-min-32-chars}"
export CSRF_SECRET="${CSRF_SECRET:-dev-only-change-in-production-min-32-chars}"

echo "==> pnpm typecheck"
pnpm typecheck

echo "==> pnpm lint"
pnpm lint

echo "==> pnpm openapi:check"
pnpm openapi:check

echo "==> pnpm test (unit + integration packages; no e2e)"
pnpm test

echo ""
echo "verify-quick: all checks passed."