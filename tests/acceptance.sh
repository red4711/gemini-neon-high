#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

cd "${PROJECT_ROOT}"

echo "[acceptance] Checking syntax..."
node --check gemini-neon-high.user.js
node --check discover.js
node --check tests/run-fixture-test.mjs

echo "[acceptance] Running headless Chromium fixture test suite..."
node tests/run-fixture-test.mjs

echo "[acceptance] All checks passed."
