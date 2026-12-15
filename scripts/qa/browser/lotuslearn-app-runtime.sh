#!/usr/bin/env bash
set -euo pipefail

check_source() {
    cd /qa/repo

    test "$(git rev-parse HEAD)" = "$QA_HEAD"
    test "$(git branch --show-current)" = "$QA_BRANCH"
    git status --porcelain=v1 -uall \
        | LC_ALL=C sort > /qa/browser.actual.status

    LC_ALL=C sort /input/expected.status \
        > /qa/browser.expected.status

    diff -u /qa/browser.expected.status \
        /qa/browser.actual.status

    while IFS=$'\t' read -r expected file; do
        test -f "$file"
        actual="$(git -c core.safecrlf=false hash-object -- "$file")"
        test "$actual" = "$expected"
    done < /input/expected.blobs

    while IFS=$'\t' read -r expected file; do
        test -f "$file"
        actual="$(sha256sum "$file" | cut -d ' ' -f 1)"
        test "$actual" = "$expected"
    done < /input/expected.sha256

    cmp /input/runtime.sh \
        scripts/qa/browser/lotuslearn-app-runtime.sh

    cmp /input/prepare-snapshot.sh \
        scripts/qa/prepare-snapshot.sh

    git diff HEAD --check

    echo "BROWSER_SNAPSHOT_INTEGRITY=PASS"

    shopt -s nullglob

    for file in .env .env.*; do
        if [[ ! -e "$file" && ! -L "$file" ]]; then
            continue
        fi

        if [[ "$file" != ".env.example" || ! -f "$file" || -L "$file" ]]; then
            echo "UNAPPROVED_ENV_FILE"
            exit 1
        fi
    done

    shopt -u nullglob
}

case "${1:-}" in

setup)
    bash /input/prepare-snapshot.sh

    # Preserve approved worktree bytes after canonical Git certification.
    # This configuration is local to the disposable QA checkout.
    git -C /qa/repo config --local core.autocrlf input

    while IFS=$'\t' read -r expected file; do
        test -f "/input/raw/$file"
        test ! -L "/input/raw/$file"
        test -f "/qa/repo/$file"
        test ! -L "/qa/repo/$file"

        actual="$(sha256sum "/input/raw/$file" | cut -d ' ' -f 1)"

        if [[ "$actual" != "$expected" ]]; then
            echo "RAW_SNAPSHOT_TRANSPORT_MISMATCH: $file"
            exit 1
        fi

        cp -- "/input/raw/$file" "/qa/repo/$file"
    done < /input/expected.sha256

    check_source

    npm ci

    python3 -m venv /qa/venv

    /qa/venv/bin/python -m pip install -e ./pipelines
    /qa/venv/bin/python -m pip check
    /qa/venv/bin/python -I -B -c 'import psycopg'

    check_source

    echo "ACTUAL_APP_DEPENDENCIES=PASS"
    ;;

build)
    check_source

    npm run build

    test -s dist/client/index.html
    test -s dist/server.js

    python3 -B - <<'PY'
from pathlib import Path
from shutil import copy2
from hashlib import file_digest

dist = Path("dist/client")
client = dist.parent / "qa-client"
public = Path("public")

assert dist.is_dir() and not dist.is_symlink()
assert not client.exists() and not client.is_symlink()

public_files = set()

if public.exists() or public.is_symlink():
    assert public.is_dir() and not public.is_symlink()

    for item in public.rglob("*"):
        assert not item.is_symlink()

        if item.is_dir():
            continue

        assert item.is_file()

        rel = item.relative_to(public).as_posix()

        assert rel not in {"server.js", "server.js.map"}
        assert not rel.startswith("qa-client/")

        public_files.add(rel)

frontend = []

for item in sorted(dist.rglob("*")):
    assert not item.is_symlink()

    if item.is_dir():
        continue

    assert item.is_file()

    rel = item.relative_to(dist).as_posix()

    assert rel not in {"server.js", "server.js.map", "qa-client"}

    allowed = (
        rel == "index.html"
        or rel.startswith("assets/")
        or rel in public_files
    )

    if not allowed:
        raise RuntimeError("UNKNOWN_BUILD_ARTIFACT:" + rel)

    frontend.append((item, rel))

assert any(rel == "index.html" for _, rel in frontend)
assert any(
    rel.startswith("assets/") and rel.endswith(".js")
    for _, rel in frontend
)

client.mkdir()

for original, rel in frontend:
    destination = client / rel
    destination.parent.mkdir(parents=True, exist_ok=True)

    copy2(original, destination)

    with original.open("rb") as a, destination.open("rb") as b:
        assert file_digest(a, "sha256").digest() == \
            file_digest(b, "sha256").digest()

assert not (client / "server.js").exists()
assert not (client / "server.js.map").exists()

print("QA_CLIENT_ARTIFACT_COUNT=" + str(len(frontend)))
print("QA_CLIENT_ARTIFACTS=PASS")
PY

    cmp dist/client/index.html dist/qa-client/index.html

    node --input-type=module - <<'JS'
import assert from "node:assert/strict";
import { loadAppConfig } from "./server/config/index.js";

assert.equal(
  loadAppConfig({
    NODE_ENV: "test",
    SDP_PROVIDER: "deterministic"
  }).privacyProvider,
  "deterministic"
);

assert.throws(
  () => loadAppConfig({
    NODE_ENV: "production",
    SDP_PROVIDER: "deterministic"
  }),
  /Production environment strictly forbids/
);

console.log("PRODUCTION_PRIVACY_NEGATIVE_TEST=PASS");
JS

    check_source

    echo "ACTUAL_APP_PRODUCTION_BUILD=PASS"
    ;;

serve)
    check_source

    test "${NODE_ENV:-}" = test
    test "${SDP_PROVIDER:-}" = deterministic
    test "${PORT:-}" = 3000
    test "${DISABLE_HMR:-}" = true

    for key in GEMINI_API_KEY GOOGLE_CLOUD_PROJECT \
        GCP_PROJECT_ID GOOGLE_APPLICATION_CREDENTIALS \
        GOOGLE_API_KEY
    do
        if [[ -n "$(printenv "$key" || true)" ]]; then
            echo "UNAPPROVED_CLOUD_CONFIGURATION"
            exit 1
        fi
    done

    [[ "${QA_PASSWORD:-}" =~ ^[a-f0-9]{32}$ ]]

    export LOTUSLEARN_TEST_DATABASE_URL="postgresql://postgres:${QA_PASSWORD}@127.0.0.1:5432/lotuslearn_test"

    export LOTUSLEARN_DATABASE_URL="$LOTUSLEARN_TEST_DATABASE_URL"

    export LOTUSLEARN_PYTHON_BIN="/qa/venv/bin/python"
    export LOTUSLEARN_PYTHON_EXECUTABLE="$LOTUSLEARN_PYTHON_BIN"
    export PYTHONDONTWRITEBYTECODE=1

    unset QA_PASSWORD

    /qa/venv/bin/python -B - <<'PY'
import os
import time
from pathlib import Path
from urllib.parse import urlparse

import psycopg
import lotuslearn_pipeline.postgres as postgres_module
from lotuslearn_pipeline.postgres import PostgresAnalyticalDatabase

url = os.environ["LOTUSLEARN_TEST_DATABASE_URL"]
parsed = urlparse(url)

assert url == os.environ["LOTUSLEARN_DATABASE_URL"]
assert parsed.hostname == "127.0.0.1"
assert parsed.port == 5432
assert parsed.path == "/lotuslearn_test"

expected = (
    Path.cwd()
    / "pipelines/src/lotuslearn_pipeline/postgres.py"
).resolve()

assert Path(postgres_module.__file__).resolve() == expected

for attempt in range(60):
    try:
        with psycopg.connect(url, connect_timeout=3) as conn:
            identity = conn.execute("""
                SELECT current_database(),
                       current_user,
                       current_setting('server_version_num')::int
            """).fetchone()

            tables = conn.execute("""
                SELECT count(*)
                FROM information_schema.tables
                WHERE table_schema = 'public'
            """).fetchone()[0]

            assert identity[0] == "lotuslearn_test"
            assert identity[1] == "postgres"
            assert 180000 <= identity[2] < 190000
            assert tables == 0

        break

    except psycopg.OperationalError:
        if attempt == 59:
            raise
        time.sleep(2)

print("FRESH_POSTGRES_18=PASS", flush=True)

db = PostgresAnalyticalDatabase(connection_url=url)

try:
    applied = db.initialize_schema()

    assert isinstance(applied, list)
    assert applied
    assert db.initialize_schema() == []

    print("MIGRATIONS_APPLIED=" + str(len(applied)), flush=True)
    print("MIGRATION_IDEMPOTENCY=PASS", flush=True)

finally:
    db.close()

with psycopg.connect(url) as conn:
    table = conn.execute("""
        SELECT to_regclass('public.teacher_interventions')
            IS NOT NULL
    """).fetchone()[0]

    assert table

    count = conn.execute("""
        SELECT count(*) FROM public.teacher_interventions
    """).fetchone()[0]

    assert count == 0

print("CANONICAL_MIGRATIONS=PASS", flush=True)
print("TEACHER_INTERVENTIONS_INITIAL_STATE=EMPTY", flush=True)
PY

    echo "TEST_PRIVACY_PROVIDER=deterministic"
    echo "CLOUD_CREDENTIALS=ABSENT"
    echo "ACTUAL_APP_STARTING"

    test -s dist/qa-client/index.html
    cmp dist/client/index.html dist/qa-client/index.html
    test ! -e dist/qa-client/server.js
    test ! -e dist/qa-client/server.js.map

    export LOTUSLEARN_QA_SERVE_DIST=1
    echo "QA_STATIC_SERVING=PASS"

    exec node server.js
    ;;

verify)
    check_source
    ;;

*)
    echo "INVALID_APP_RUNTIME_MODE"
    exit 1
    ;;

esac
