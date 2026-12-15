# LotusLearn AI

An evidence-grounded educational intelligence and data engineering
platform that transforms student work into structured diagnostic
evidence and teacher-reviewed instructional interventions.

LotusLearn combines privacy-aware ingestion, deterministic validation,
durable persistence, governed analytics and operational reliability.
The interactive Classroom World provides a teacher-facing product
experience built on these contracts.

**For engineering reviewers:** Start with the
[portfolio brief](docs/PORTFOLIO.md), the
[reproducible demonstration](docs/DEMO.md) and the
[engineering case study](docs/ENGINEERING_CASE_STUDY.md).

## Engineering highlights

- Canonical analytical events with deterministic SHA-256 identities.
- Python ingestion, schema validation and privacy-oriented persistence.
- PostgreSQL 18 transactions, checksummed migrations, replay and recovery.
- SQLite support for hermetic analytical execution.
- dbt staging, intermediate and mart layers.
- Dataset reconciliation, data-quality evaluation and execution lineage.
- Metadata snapshots, drift classification and governance policy gates.
- Go governance query contracts and PostgreSQL repository implementation.
- Execution-health metrics, Prometheus and Alertmanager integration.
- JavaScript-only frontend and Node runtime; no tracked TypeScript files.

## Architecture

```mermaid
flowchart TD
    UI["React teacher interface / Classroom World"]
    API["Node.js API and orchestration"]
    PRIV["Privacy gateway"]
    PY["Python observer and diagnosis"]
    STR["Node strategy, verifier and validation"]
    EVENT["Python analytical event producer"]
    ING["Schema and privacy validation / ingestion"]
    DB[("PostgreSQL 18")]
    SQL[("SQLite analytical backend")]
    DBT["dbt analytical models"]
    GOV["Metadata governance / Go query repository"]
    OBS["Execution exporter / Prometheus / Alertmanager"]
    INT["Teacher intervention command"]

    UI --> API
    API --> PRIV
    PRIV --> PY
    PY --> STR
    STR --> UI
    STR -. analytical export .-> EVENT
    EVENT --> ING
    ING --> DB
    ING --> SQL
    UI --> INT
    INT --> API
    API -->|Python persistence bridge| DB
    DB --> DBT
    DB --> GOV
    DBT -->|Metadata manifest| GOV
    DB --> OBS
```

This is a logical component map, not a claim that every component runs
inside one HTTP request or one deployed service.

See the [architecture guide](docs/ARCHITECTURE.md) for runtime ownership,
data contracts and deployment boundaries.

## Technology stack

| Layer | Technology |
| --- | --- |
| Product interface | React, JavaScript/JSX, Three.js, Vite, Tailwind CSS |
| API and orchestration | Node.js 22+, Express, Zod |
| Data and AI runtime | Python, JSON Schema, psycopg, Google Gen AI |
| Operational persistence | PostgreSQL 18; SQLite for local analytics |
| Analytical transformation | dbt |
| Data-quality analysis | pandas, NumPy, scikit-learn |
| Governance queries | Go, pgx |
| Operational tooling | Docker, Prometheus, Alertmanager |
| Verification | Node test runner, pytest, Ruff, oxlint, GitHub Actions |

## Certified portfolio baseline - 15 December 2026

The engineering baseline is commit `8a94a5bbbb5237822e7f999250bc02ab80c7287b`.
PR #65 integrated QA and static-asset security remediation; PR #66
restored governance execution on main pushes. All five required CI
jobs succeeded on this exact main commit.

Composite local evidence: 1,933/1,933 Node tests (78 suites),
681/681 ordinary Python tests plus 49/49 subtests,
188/188 dbt execution results, 17/17 PostgreSQL migrations,
operational-to-analytical parity, and native browser acceptance
(10 modes, 150 gates, 133 verified screenshots).
Earlier results and an exact QA-only correction were reconciled with
fresh browser acceptance; this is not a full regression rerun on every
later commit.

The original PR #65 main-push governance job remains recorded as skipped.
A separate retrospective exact-pair governance attestation passed;
it does not rewrite the historical CI result.

Repository ruleset 29553266 protects main with pull requests, five
required checks, strict freshness, conversation resolution, merge commits
and no configured bypass actors. Zero human approvals accommodates the
solo-maintainer workflow. The ruleset is configured and read back, not
tested by an intentional prohibited push.

This is a source-portfolio certification baseline, not a certified cloud
deployment, measured production workload or real-student outcome.
The older sections below describe their original historical scopes.

## Historical QA-02 local acceptance - V6 (13 December 2026)

The exact V6 worktree completed local QA-02 certification on 13 December 2026 (87I-V6-C-R1). This is not a GitHub CI, merge, production or release approval.

| Certified V6 metric | Result |
| --- | --- |
| Full local Node regression | 1,907/1,907 across 228 canonical test files |
| Browser acceptance | 10/10 modes; 150/150 gates; 133 screenshots |
| Final evidence closure | 77/77 checks; 952 indexed payloads |
| Local QA-02 milestone | 100%; release authorization pending |

Six browser modes were recovered from revalidated native PASS evidence (original process exit codes unavailable); four were freshly executed after resume. Screenshot hashes and dimensions were checked, not pixel equivalence. No fresh standalone Python regression was executed for V6.

### Historical intermediate evidence (before V6)

The following figures describe the earlier worktree and its then-pending checks, not the certified V6 outcome.

QA-02 introduces automated real-browser acceptance and defensive
lifecycle controls in the local QA worktree. This is a release
candidate, not a merged or deployed QA-02 release.

| Evidence | Scope and result |
| --- | --- |
| Earlier QA-02 full local regression (87F) | 1,785/1,785 across 222 test files |
| Historical canonical Node discovery (V4) | 227 test files |
| Installed targeted regression (87H-D3A) | 121/121 tests |
| Intermediate runtime acceptance (87H-D3B) | App lifecycle positive and readiness-negative controls; default smoke 12/12 gates |
| Historical projected Full regression | 1,901 tests; not yet run at this checkpoint |
| All-mode browser certification at this historical checkpoint | Pending |

The earlier 87F evidence covers ten application modes, 150 acceptance
gates and 133 screenshots. It is historical evidence, not fresh
certification of the current worktree.

See the [QA engineering case study](docs/ENGINEERING_CASE_STUDY.md)
and [local QA guide](scripts/qa/README.md). Independent GitHub CI,
merge and release approval remain separate requirements.

## Verified release baseline

The November 2026 release was integrated through
[PR #57](https://github.com/Khoale1220/lotuslearn-ai/pull/57)
and CI coverage was strengthened through
[PR #58](https://github.com/Khoale1220/lotuslearn-ai/pull/58).

| Evidence | Accepted result |
| --- | --- |
| Full Node regression on GitHub CI | 1,322/1,322 across 150 test files |
| Historical full local Python regression | 681/681 |
| PostgreSQL migration smoke | 17/17 |
| Pull-request CI | Five principal gates passed |
| Main-branch CI | Four principal push-event gates passed |
| Teacher intervention persistence | Create, exact replay, conflict and invalid-input checks passed |
| Classroom World manual acceptance | 12/12 user-confirmed checks |
| Controlled idle performance | Eight accepted measurement windows, approximately 60 FPS |

These are release-specific observations, not continuous production
SLOs or a claim of complete code coverage.

See the [engineering case study](docs/ENGINEERING_CASE_STUDY.md) for
evidence scope, design trade-offs and residual limitations.

## Local development

Use a fresh checkout, Node.js 22+, Git and an isolated Python 3.11
virtual environment. Docker is required for the full PostgreSQL
regression procedure.

From the repository root, in Bash:

```bash
npm ci
python -m pip install -e "./pipelines[dev]"
export LOTUSLEARN_PYTHON_BIN="$(command -v python)"
export LOTUSLEARN_PYTHON_EXECUTABLE="$LOTUSLEARN_PYTHON_BIN"
cp .env.example .env
npm run dev
```

Review `.env.example` before configuring the application. Keep credentials
outside Git. The deterministic privacy provider is intended for local
development and testing; it does not establish a live cloud inference
configuration. Use synthetic classroom data in demonstrations.

For persistent teacher-intervention operations, configure a dedicated
PostgreSQL database and initialize it through the canonical Python
migration implementation. Do not substitute SQLite for this operation.

Run the development server only in an appropriate trusted environment.

## Quality gates and verification

```bash
npm run verify:zero-typescript
npm run lint
npm run lint:python
npm run build
npm test -- --list
```

The last command inventories Node test files without contacting a database.

Run full Node and Python regression only in the disposable PostgreSQL
session described below. Use a separate isolated database for dbt
builds, fixture loading and destructive integration procedures.


### Running PostgreSQL Regression Tests

The full Node test command discovers JavaScript test files in the Git
checkout, including the real Node-to-Python-to-PostgreSQL integration
tests. It requires an initialized, disposable PostgreSQL 18 database
named `lotuslearn_test`.

Never point regression tests at a development or production database.
Both test database URLs must refer to the same dedicated loopback
database. The test runner rejects an absent or unsafe database
configuration.

With Node.js 22+, Docker, and an activated Python 3.11 virtual
environment, run the following Bash commands from the repository root:

```bash
npm ci
python -m pip install -e "./pipelines[dev]"
python -m pip install -r analytics/requirements.txt

(
  set -euo pipefail

  QA_PASSWORD="$(python -c 'import secrets; print(secrets.token_hex(24))')"

  QA_CONTAINER="$(POSTGRES_PASSWORD="$QA_PASSWORD" docker run \
    --rm -d \
    -e POSTGRES_PASSWORD \
    -e POSTGRES_USER=postgres \
    -e POSTGRES_DB=lotuslearn_test \
    -p 127.0.0.1:55432:5432 \
    postgres:18)"

  trap 'docker stop "$QA_CONTAINER" >/dev/null' EXIT

  for attempt in $(seq 1 60); do
    if docker exec "$QA_CONTAINER" \
      pg_isready -h 127.0.0.1 -U postgres -d lotuslearn_test; then
      break
    fi
    sleep 1
  done

  docker exec "$QA_CONTAINER" \
    pg_isready -h 127.0.0.1 -U postgres -d lotuslearn_test

  export LOTUSLEARN_TEST_DATABASE_URL="postgresql://postgres:${QA_PASSWORD}@127.0.0.1:55432/lotuslearn_test"
  export LOTUSLEARN_DATABASE_URL="$LOTUSLEARN_TEST_DATABASE_URL"
  export LOTUSLEARN_PYTHON_BIN="$(command -v python)"
  export LOTUSLEARN_PYTHON_EXECUTABLE="$LOTUSLEARN_PYTHON_BIN"

  export LOTUSLEARN_DB_HOST=127.0.0.1
  export LOTUSLEARN_DB_PORT=55432
  export LOTUSLEARN_DB_USER=postgres
  export LOTUSLEARN_DB_PASSWORD="$QA_PASSWORD"
  export LOTUSLEARN_DB_NAME=lotuslearn_test
  export LOTUSLEARN_ANALYTICS_SCHEMA=analytics
  export LOTUSLEARN_OPERATIONAL_SCHEMA=public
  export DBT_MANIFEST_PATH="$PWD/analytics/target/manifest.json"

  python - <<'PY'
from lotuslearn_pipeline.postgres import PostgresAnalyticalDatabase

db = PostgresAnalyticalDatabase()
try:
    db.initialize_schema()
finally:
    db.close()
PY

  dbt parse --project-dir analytics --profiles-dir analytics \
    --warn-error --no-partial-parse

  npm test
  python -m pytest pipelines/tests
)
```

Inspect the discovered Node test inventory without running tests or
connecting to a database:

```bash
npm test -- --list
```

The container created by the example is disposable and is stopped on
shell exit. Use a separate fresh QA database for other destructive
integration-test or smoke-test workflows.

## Data Science Readiness & Research Questions

LotusLearn collects structured, de-identified diagnostic telemetry designed for empirical educational evaluation. The DE-01 relational schema supports three initial research questions:

1. Research Question 1: What is the empirical correlation between cluster prevalence ($P_c$) and student support tier allocation in formative diagnostic assessments?
2. Research Question 2: How accurately does the grounded citation integrity ratio ($R_{\text{grounding}}$) predict teacher acceptance versus modification ($R_{\text{mod}}$) of AI-generated instructional recommendations?
3. Research Question 3: What is the longitudinal decay rate of grammatical misconceptions (such as finished-time markers with present perfect) when targeted with code-verified differentiated interventions? [BLOCKED until a privacy-preserving stable learner identity exists]

## Runtime configuration

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | Development, test or production runtime |
| `SDP_PROVIDER` | Deterministic local provider or Google Cloud SDP |
| `GEMINI_API_KEY` | Server-side live Gemini inference credential |
| `GOOGLE_CLOUD_PROJECT` | Google Cloud project for the privacy provider |
| `LOTUSLEARN_PYTHON_BIN` | Explicit Python executable for persistence |
| `LOTUSLEARN_PYTHON_EXECUTABLE` | Explicit Python executable for AI adapters |
| `LOTUSLEARN_DATABASE_URL` | Analytical/persistence database configuration |
| `LOTUSLEARN_TEST_DATABASE_URL` | Dedicated disposable test database |
| `LOTUSLEARN_MONITORING_DATABASE_URL` | Separate monitoring connection |

SQLite is supported by the analytical pipeline. A configured PostgreSQL
database is required by durable teacher-intervention persistence.

Production mode requires the production privacy-provider configuration.
Live cloud authentication, provider behavior and actual cloud deployment
require separate acceptance.

## Documentation
- [Synthetic-data engineering demonstration](docs/DEMO.md)

- [Architecture and data flow](docs/ARCHITECTURE.md)
- [Engineering case study](docs/ENGINEERING_CASE_STUDY.md)
- [Data foundation and historical domain model](docs/DATA_FOUNDATION.md)
- [Architecture decision records](docs/adr/README.md)
- [Deployment and operational guardrails](docs/DEPLOYMENT.md)
- [Monitoring integration](monitoring/INTEGRATION.md)
- [Monitoring reliability](monitoring/RELIABILITY.md)
- [Contributing guidelines](CONTRIBUTING.md)
- [Roadmap](ROADMAP.md)

## Known limitations

- The release has local production-bundle smoke evidence, not a certified
  live cloud deployment.
- Live Gemini and Google Cloud SDP acceptance remains outstanding.
- Alertmanager's default receiver is local-noop; production paging is
  not active.
- The Go governance component is not presented as a verified deployed
  HTTP service.
- Idle performance evidence is not a load test or a GPU benchmark.
- Classroom World manual telemetry was not independently accepted.
- No claim is made about real-student learning outcomes or production
  traffic scale.

The educator retains review authority over instructional recommendations.
