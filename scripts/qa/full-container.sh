#!/usr/bin/env bash
set -euo pipefail

check_snapshot() {
    cd /qa/repo

    test "$(git rev-parse HEAD)" = "$QA_HEAD"
    test "$(git branch --show-current)" = "$QA_BRANCH"

    git status --porcelain=v1 -uall \
        | LC_ALL=C sort > /qa/actual.status

    LC_ALL=C sort /input/expected.status \
        > /qa/expected.sorted

    diff -u /qa/expected.sorted /qa/actual.status

    while IFS=$'\t' read -r expected path; do
        test -f "$path"
        actual="$(git -c core.safecrlf=false hash-object -- "$path")"
        test "$actual" = "$expected"
    done < /input/expected.blobs

    git diff HEAD --check

    echo "SNAPSHOT_INTEGRITY=PASS"
}

zero_typescript() {
    git ls-files --cached --others --exclude-standard \
        > /qa/source-paths.txt

    if grep -Ei '\.(ts|tsx|mts|cts)$' /qa/source-paths.txt; then
        echo "UNAPPROVED_TYPESCRIPT_SOURCE"
        exit 1
    fi

    npm run verify:zero-typescript
}

case "${1:-}" in

setup)
    bash /input/prepare-snapshot.sh

    cd /qa/repo

    cmp /input/full-container.sh \
        scripts/qa/full-container.sh

    check_snapshot

    echo "=== NODE DEPENDENCIES ==="
    npm ci

    echo "=== PYTHON DEPENDENCIES ==="
    python3 -m venv /qa/venv

    /qa/venv/bin/python -m pip install --upgrade pip
    /qa/venv/bin/python -m pip install -e ./pipelines
    /qa/venv/bin/python -m pip check

    /qa/venv/bin/python -I -B -c 'import psycopg'

    check_snapshot

    echo "DEPENDENCY_BOOTSTRAP=PASS"
    ;;

run)
    cd /qa/repo

    export PATH="/qa/venv/bin:$PATH"
    export LOTUSLEARN_PYTHON_BIN="/qa/venv/bin/python"
    export LOTUSLEARN_PYTHON_EXECUTABLE="$LOTUSLEARN_PYTHON_BIN"

    [[ "${QA_PASSWORD:-}" =~ ^[a-f0-9]{32}$ ]]

    export LOTUSLEARN_TEST_DATABASE_URL="postgresql://postgres:${QA_PASSWORD}@127.0.0.1:5432/lotuslearn_test"
    export LOTUSLEARN_DATABASE_URL="$LOTUSLEARN_TEST_DATABASE_URL"

    check_snapshot

    echo "=== RUNTIME ==="
    node --version
    npm --version
    python --version

    echo "=== LINT ==="
    npm run lint
    echo "LINT=PASS"

    echo "=== ZERO TYPESCRIPT ==="
    zero_typescript

    echo "=== CANONICAL MIGRATIONS ==="

    python -B - <<'PY'
import os
import time
from pathlib import Path
from urllib.parse import urlparse

import psycopg
import lotuslearn_pipeline.postgres as pg

from lotuslearn_pipeline.postgres import PostgresAnalyticalDatabase

expected_source = (
    Path.cwd()
    / "pipelines"
    / "src"
    / "lotuslearn_pipeline"
    / "postgres.py"
).resolve()

if Path(pg.__file__).resolve() != expected_source:
    raise RuntimeError("Incorrect pipeline source")

url = os.environ["LOTUSLEARN_TEST_DATABASE_URL"]
parsed = urlparse(url)

if (
    url != os.environ["LOTUSLEARN_DATABASE_URL"]
    or parsed.hostname != "127.0.0.1"
    or parsed.port != 5432
    or parsed.path != "/lotuslearn_test"
):
    raise RuntimeError("Unsafe QA database URL")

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

            if (
                identity[0] != "lotuslearn_test"
                or identity[1] != "postgres"
                or not 180000 <= identity[2] < 190000
                or tables != 0
            ):
                raise RuntimeError("Fresh database contract failed")
        break

    except psycopg.OperationalError:
        if attempt == 59:
            raise
        time.sleep(2)

print("ISOLATED_POSTGRES_18=PASS")

db = PostgresAnalyticalDatabase(connection_url=url)

try:
    applied = db.initialize_schema()

    if not isinstance(applied, list) or not applied:
        raise RuntimeError("Unexpected migration result")

    print("MIGRATIONS_APPLIED=" + str(len(applied)))

    for migration in applied:
        print("APPLIED:", migration)

    if db.initialize_schema() != []:
        raise RuntimeError("Migration idempotency failed")

    print("MIGRATION_IDEMPOTENCY=PASS")

finally:
    db.close()

with psycopg.connect(url) as conn:
    exists = conn.execute("""
        SELECT to_regclass('public.teacher_interventions')
            IS NOT NULL
    """).fetchone()[0]

    if not exists:
        raise RuntimeError("Required table missing")

print("CANONICAL_MIGRATIONS=PASS")
PY

    echo "=== FULL NODE REGRESSION ==="

    if npm test 2>&1 | sed -E \
        "s/${QA_PASSWORD}/[REDACTED]/g; s#postgres(ql)?://[^[:space:]]+#[DB_URL_REDACTED]#g" \
        > /evidence/regression.log
    then
        tail -n 30 /evidence/regression.log
    else
        tail -n 80 /evidence/regression.log
        grep -n -A 12 '^not ok' /evidence/regression.log || true
        exit 1
    fi

    grep -Fxq 'FULL_NODE_REGRESSION=PASS' \
        /evidence/regression.log

    marker="$(grep -E '^NODE_TESTS_PASSED=[0-9]+/[0-9]+$' \
        /evidence/regression.log | tail -n 1)"

    [[ "$marker" =~ ^NODE_TESTS_PASSED=([0-9]+)/([0-9]+)$ ]]

    passed="${BASH_REMATCH[1]}"
    total="${BASH_REMATCH[2]}"

    test "$total" -gt 0
    test "$passed" -eq "$total"

    if test "${QA_EXPECTED_TESTS:-0}" -gt 0; then
        test "$total" -eq "$QA_EXPECTED_TESTS"
    fi

    echo "$marker"
    echo "FULL_NODE_REGRESSION=PASS"

    unset LOTUSLEARN_DATABASE_URL
    unset LOTUSLEARN_TEST_DATABASE_URL
    unset QA_PASSWORD

    echo "=== PRODUCTION BUILD ==="

    npm run build

    echo "PRODUCTION_BUILD=PASS"

    check_snapshot
    zero_typescript

    echo "FULL_CONTAINER_CERTIFICATION=PASS"
    ;;

*)
    echo "UNSUPPORTED_FULL_CONTAINER_MODE"
    exit 1
    ;;

esac
