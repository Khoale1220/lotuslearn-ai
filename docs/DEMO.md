# Reproducible synthetic-data engineering demonstration

## Scope and evidence authority

G12.4 validates the existing LotusLearn AI data engineering
architecture with deterministic synthetic data in a disposable,
loopback-only PostgreSQL 18 environment.

The accepted execution used repository commit `ba2997c1bc4ba4381ea5da9d388ad24808390466`.
This was a controlled local demonstration, not a cloud deployment,
production workload benchmark or real-student evaluation.

| Check | Observed result |
| --- | --- |
| PostgreSQL migrations | 17/17, checksums verified |
| Persisted synthetic analytical events | 9 |
| Duplicate attempts | 1 |
| Conflicting attempts | 1 |
| Invalid event rejection | PASS |
| dbt models | 20: 10 staging, 4 intermediate, 6 marts |
| dbt build and tests | PASS |
| Operational-to-analytical parity | PASS |
| Metadata snapshot validation | PASS |
| Identical-snapshot governance comparison | PASS, zero drift |
| One-shot Prometheus exposition | PASS |
| Owned PostgreSQL Docker cleanup | PASS |
| Local full regression rerun | Not required |

The comparison of two equivalent metadata snapshots demonstrates
the no-drift case. It does not replace the pull-request governance
policy gate or a controlled schema-drift experiment.

## Reproduce the core data path

Use a fresh checkout, Python 3.11 with the pipeline and dbt
dependencies installed, dbt-postgres, Docker and Bash (Linux,
macOS or WSL). Refer to the [README](../README.md) for dependency
setup and safety restrictions.

The following commands use a new synthetic QA database only.
Execute them from the repository root in a trusted local environment.
Do not use a development, shared or production database.

```bash
set -euo pipefail

export PYTHONPATH="$PWD/pipelines/src"
export LOTUSLEARN_DB_HOST=127.0.0.1
export LOTUSLEARN_DB_PORT=55432
export LOTUSLEARN_DB_USER=lotuslearn_qa
export LOTUSLEARN_DB_NAME=lotuslearn_test
export LOTUSLEARN_ANALYTICS_SCHEMA=analytics
export LOTUSLEARN_OPERATIONAL_SCHEMA=public

export LOTUSLEARN_DB_PASSWORD="$(python -c 'import secrets; print(secrets.token_hex(24))')"
export POSTGRES_PASSWORD="$LOTUSLEARN_DB_PASSWORD"

export LOTUSLEARN_TEST_DATABASE_URL="postgresql://lotuslearn_qa:${LOTUSLEARN_DB_PASSWORD}@127.0.0.1:55432/lotuslearn_test"
export LOTUSLEARN_DATABASE_URL="$LOTUSLEARN_TEST_DATABASE_URL"
export DBT_MANIFEST_PATH="$PWD/analytics/target/manifest.json"

qa_name="llqa-g12-$(python -c 'import secrets; print(secrets.token_hex(5))')"
qa_dir="$(mktemp -d)"

docker image inspect postgres:18 >/dev/null

qa_container="$(docker run --rm -d \
  --name "$qa_name" \
  --label lotuslearn.qa.scope=g12 \
  -p 127.0.0.1:55432:5432 \
  -e POSTGRES_PASSWORD \
  -e POSTGRES_USER=lotuslearn_qa \
  -e POSTGRES_DB=lotuslearn_test \
  postgres:18)"

trap 'docker stop "$qa_container" >/dev/null 2>&1 || true' EXIT

ready=0
for attempt in $(seq 1 60); do
  if docker exec "$qa_container" \
      pg_isready -U lotuslearn_qa -d lotuslearn_test >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done

test "$ready" -eq 1

python -m lotuslearn_pipeline.cli --command migrate
python -m lotuslearn_pipeline.cli --command verify

python analytics/scripts/load_reliability_fixtures_to_postgres.py

dbt debug --project-dir analytics --profiles-dir analytics
dbt parse --project-dir analytics --profiles-dir analytics --warn-error --no-partial-parse
dbt build --project-dir analytics --profiles-dir analytics --warn-error

python analytics/scripts/verify_dbt_parity.py

python -m lotuslearn_pipeline.metadata_ci_gate extract \
  --manifest analytics/target/manifest.json \
  --repo-root "$PWD" \
  --output "$qa_dir/metadata-a.json"

python -m lotuslearn_pipeline.metadata_ci_gate extract \
  --manifest analytics/target/manifest.json \
  --repo-root "$PWD" \
  --output "$qa_dir/metadata-b.json"

commit="$(git rev-parse HEAD)"

python -m lotuslearn_pipeline.metadata_ci_gate compare \
  --baseline "$qa_dir/metadata-a.json" \
  --candidate "$qa_dir/metadata-b.json" \
  --baseline-commit "$commit" \
  --candidate-commit "$commit" \
  --evidence "$qa_dir/governance.json"

python -m lotuslearn_pipeline.execution_health_cli \
  --stale-after-seconds 300 \
  --limit 100 \
  --format prometheus > "$qa_dir/metrics.prom"

grep -q 'lotuslearn_execution_health_running_sampled' \
  "$qa_dir/metrics.prom"

echo "CORE_DATA_DEMONSTRATION=PASS"
echo "LOCAL_QA_EVIDENCE=$qa_dir"
```

The accepted Windows QA execution additionally asserted immutable
event identity, database row counts, duplicate/conflict outcomes,
invalid-event rejection and migration replay. These additional
assertions are recorded in the scoped QA evidence; the command
sequence above is the reproducible core data-path walkthrough,
not a claim that every private QA assertion is reproduced.

On Windows, the historical fixture verifier may report byte drift
when Git materializes JSON with CRLF line endings. G12.4 verified
the generated fixture against the committed Git blob and separately
confirmed the Windows working copy differed only in line endings.
Do not bypass genuine fixture-content mismatches.

## Public evidence

The curated [demo evidence summary](demo-evidence.json) contains
measured counts, accepted gate statuses and SHA-256 digests.

The local execution report SHA-256 is:

`0f5311935ea7c9649976bd88ca566a3f5a6afe6eaed4014338bf03ff9e1ea381`

The canonical fixture Git blob SHA-256 is:

`380bc5ae0c1a1df1128d1108488dec20760fd1e1bd903740597b35a35972e3fc`

Raw local logs, credentials, container identifiers and machine paths
are not published.

## Limitations

- Live Gemini and Google Cloud SDP acceptance: NOT_RUN.
- Public cloud deployment and real-user outcomes: NOT_VERIFIED.
- Production paging: NOT_RUN; local-noop remains the default.
- Prometheus verification covers scoped exposition, not production monitoring.
- Teacher intervention and Classroom World results are reused from
  their previously accepted release checkpoints, not rerun here.
- Source regression and PR CI are independently tracked.
- No production throughput, uptime or educational-impact claim is made.

For design rationale and reliability cases, see the
[engineering case study](ENGINEERING_CASE_STUDY.md).
