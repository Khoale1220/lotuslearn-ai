#!/usr/bin/env bash

set -euo pipefail

echo "=== LOTUSLEARN QA RUNTIME SMOKE TEST ==="

node -e 'if (process.versions.node.split(".")[0] !== "22") process.exit(1)'

echo "NODE_VERSION=$(node --version)"
echo "NPM_VERSION=$(npm --version)"

test "$(npm --version)" = "10.9.9"

python3 -c 'import sys; assert sys.version_info[:2] == (3,11)'

python3 --version
git --version

command -v git >/dev/null
command -v bash >/dev/null

tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT

python3 -m venv "$tmp/venv"

"$tmp/venv/bin/python" -I -B -c 'import sys; assert sys.prefix != sys.base_prefix'

"$tmp/venv/bin/python" -m pip --version

echo "PYTHON_VENV=PASS"
echo "QA_RUNTIME_SMOKE=PASS"
