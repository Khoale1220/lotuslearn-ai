# LotusLearn

An evidence-grounded educational assessment platform that processes student work into diagnostic misconception patterns and actionable next-lesson interventions.

## What it does

LotusLearn ingests student responses (typed text or photographed handwritten worksheets), sanitizes sensitive personal information, extracts grounded evidence, groups recurring student errors into misconception clusters, and drafts differentiated lesson recommendations for educator review.

The teacher retains complete authority: all findings and suggestions start in a pending state and must be accepted, edited, or dismissed by the educator.

## Architecture

```text
Student Submissions (Text / Images)
               │
               ▼
┌───────────────────────────────┐
│     1. Privacy Gateway        │  De-identification & Identity Normalization
└──────────────┬────────────────┘
               │  Sanitized Submissions
               ▼
┌───────────────────────────────┐
│     2. Gemini Observer        │  Multimodal Evidence Extraction & OCR
└──────────────┬────────────────┘
               │  Observations & Evidence
               ▼
┌───────────────────────────────┐
│     3. Gemini Diagnosis       │  Misconception Cluster Synthesis
└──────────────┬────────────────┘
               │  Diagnostic Claims
               ▼
┌───────────────────────────────┐
│  4. Deterministic Validator   │  Roster Math, Coverage & Quote Auditing
└──────────────┬────────────────┘
               │  Audited Clusters
               ▼
┌───────────────────────────────┐
│  5. Teaching Strategist       │  Differentiated Groupings & Lesson Sequence
└──────────────┬────────────────┘
               │  Instructional Plan
               ▼
┌───────────────────────────────┐
│  6. Semantic Verifier         │  Adversarial Grounding Audit
└──────────────┬────────────────┘
               │
               ▼
┌───────────────────────────────┐
│     7. Teacher Review         │  Educator Decisions (Accept / Edit / Dismiss)
└──────────────┬────────────────┘
               │
               ▼
┌───────────────────────────────┐
│ 8. Analytical Producer (DE-01)│  Draft 2020-12 Events -> Python Dual-Backend Pipeline (SQLite / PostgreSQL)
└───────────────────────────────┘
```

## Stack

- Frontend: React 19, JavaScript/JSX, Tailwind CSS, Lucide Icons, Vite
- Backend: Node.js, Express, JavaScript
- AI & Reasoning: Google Gen AI SDK (`@google/genai`), Gemini 3.8 Flash, Gemini 3.6 Flash, Gemini 3.5 Flash-Lite
- Privacy & Sanitization: Google Cloud Sensitive Data Protection (REST v2) with deterministic local provider
- Validation: Zod and JSON Schema Draft 2020-12
- Data Engineering (DE-01–DE-04): Python 3.10+, SQLite 3 for hermetic/local execution, PostgreSQL 18 durable backend via psycopg, versioned PostgreSQL migrations, dbt analytics transformations, pandas / NumPy / scikit-learn data-quality and anomaly-analysis tooling, pytest, ruff, jsonschema

## Data Engineering Foundation (DE-01, DE-01.1, DE-02A, DE-02B, DE-03, and DE-04)

- **DE-04 (Data Quality & Reconciliation):** Extends the Python analytical pipeline with data-quality evaluation, reconciliation, anomaly-analysis support, evaluation history, and execution correlation, with SQLite retained for hermetic/local runs and versioned PostgreSQL persistence for durable execution. Governed analytics transformations remain backed by dbt.

The data engineering milestones establish a verifiable analytical event contract, transactional idempotency, dual-backend persistence, and a governed dbt transformation layer for the LotusLearn analytical pipeline:

1. Canonical Analytical Contract (`contracts/analytical_event.schema.json`): Authored in JSON Schema Draft 2020-12. Specifies strictly typed event envelopes for `ANALYSIS_INGESTED`, `FINDING_IDENTIFIED`, `GROUP_FORMED`, `VERIFICATION_AUDITED`, and `DECISION_RECORDED`. Zero student text, raw names, emails, phone numbers, or credentials can enter the schema.
2. **Python Analytical Producer** (`pipelines/src/lotuslearn_pipeline/analytical_event_producer.py`): Canonical owner of deterministic, idempotent analytical-event production, preserving SHA-256 event-ID and authentic domain-timestamp contracts. The legacy producer was retired after parity certification and zero-runtime-consumer cutover.
3. Python Ingestion Gate (`pipelines/src/lotuslearn_pipeline/ingestion.py`): Validates incoming event payloads against Draft 2020-12 schemas using `importlib.resources` and enforces fail-closed zero-PII checks. Categorizes records into accepted, duplicate, conflict, and rejected with safe diagnostic error codes that never echo sensitive payload text.
4. Relational Storage and Authoritative Metrics:
   - SQLite Backend (`pipelines/src/lotuslearn_pipeline/storage.py`): Enforces `PRAGMA foreign_keys = ON;` on every database connection. Serves fast local development and hermetic CI unit tests.
   - PostgreSQL 18 Backend (`pipelines/src/lotuslearn_pipeline/postgres.py`): Durable production target implemented via Psycopg 3. Uses native `TIMESTAMPTZ`, `JSONB`, native booleans, strict foreign keys, and versioned migrations (`schema_migrations`). Selected for modern JSONB indexing, robust transactionality, and native temporal types. Oracle remains a candidate for future enterprise evaluation.
   - Single Metric Authority (`pipelines/src/lotuslearn_pipeline/sql/metrics.sql`): Business logic exists exclusively in authoritative SQL files executed identically across engines.
5. Standard Wheel Packaging (`pipelines/pyproject.toml`): Distributes the pipeline as a standalone wheel package containing all JSON schemas, SQL transformations, and versioned PostgreSQL migrations.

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

## Local development

```bash
# Clone the repository
git clone <repo-url>
cd lotuslearn-ai

# Install Node dependencies
npm ci

# Set up environment variables
cp .env.example .env

# Start development server (port 3000)
npm run dev
```

## Quality Gates and Verification

```bash
# Zero-TypeScript repository policy
npm run verify:zero-typescript

# Node linting
npm run lint

# Full Node regression tests: run in the disposable QA session above.

# Production bundle build
npm run build

# Python pipeline linting (ruff)
npm run lint:python

# Full Python regression tests: run in the disposable QA session above.

# dbt analytical transformation parsing and contract verification
npm run dbt:parse

# End-to-end cross-language analytical pipeline execution
npm run pipeline:run
```

## Environment

Create a `.env` file based on `.env.example`:

| Variable | Description | Required | Default |
|---|---|---|---|
| `NODE_ENV` | Runtime environment (`development`, `test`, `production`) | No | `development` |
| `SDP_PROVIDER` | Privacy provider: `deterministic` or `google` | No | `deterministic` in dev/test, `google` in prod |
| `GEMINI_API_KEY` | Google Gemini API key for server-side inference | For live AI runs | None |
| `GOOGLE_CLOUD_PROJECT` | GCP project ID for Google Cloud SDP API calls | Required in production | None |
| `LOTUSLEARN_DATABASE_URL` | PostgreSQL connection URL | No | SQLite `:memory:` when unset |

### Privacy provider modes

- `deterministic`: Fast, hermetic privacy filter for local development, automated test suites, and offline demonstrations. Does not require GCP credentials or cloud network connectivity. Strips student identifiers (names, emails, phones) and produces safe synthetic visual redactions.
- `google`: Production Google Cloud Sensitive Data Protection (DLP v2 REST API). Authenticates automatically via Google Application Default Credentials (ADC) attached to the deployed cloud workload or developer workstation. Production mode strictly enforces this provider and fails closed on startup if not configured.
