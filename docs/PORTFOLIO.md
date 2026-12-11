# LotusLearn AI - Engineering Portfolio Brief

An independent Data Engineering and Software Engineering
portfolio project built around evidence-grounded educational
analytics, data reliability and teacher-reviewed interventions.

## The engineering problem

Model-generated educational recommendations cannot establish
their own numerical correctness, provenance or durable
transaction outcomes.

LotusLearn separates AI-assisted interpretation from
deterministic contracts, privacy protection, transactional
storage, analytical transformation and human review.

## Architecture at a glance

| Responsibility | Implementation |
| --- | --- |
| Teacher-facing experience | React, JavaScript, Three.js |
| API orchestration | Node.js, Express, Zod |
| Data and AI execution | Python |
| Durable operational storage | PostgreSQL 18, psycopg |
| Analytical transformation | dbt Core |
| Metadata and lineage governance | Python, dbt manifest, Go query contracts |
| Operational observability | Execution metrics, Prometheus, Alertmanager |
| Verification | GitHub Actions, Node tests, pytest, SQL and integration gates |

Node and Python have distinct runtime responsibilities.
Go provides governance query functionality; this is not
represented as a separately deployed HTTP service.

See the [architecture guide](ARCHITECTURE.md).

## Three engineering case studies

### 1. Durable persistence and idempotent retry

A database transaction can succeed even if the acknowledgement
to the caller is lost or invalid.

The implementation preserves a canonical operation identity,
recognizes exact retries and rejects conflicting replays.

Controlled synthetic acceptance demonstrated:

- Initial create: HTTP 201.
- Exact replay: HTTP 200.
- Conflicting replay: HTTP 409.
- Invalid request: HTTP 400.
- One durable operation row and zero duplicates.
- Original persisted timestamp unchanged.
- Fail-closed UI behavior for invalid acknowledgement.

This is not a claim of exactly-once network delivery.

### 2. Closing a CI test-execution gap

An architecture audit discovered that the npm test command
explicitly selected only four Node test files, while the
repository contained 150.

The remediation introduced Git-based test discovery,
PostgreSQL 18 CI isolation, explicit runtime configuration
and fail-closed test-result verification.

Accepted GitHub CI evidence: 1,322/1,322 tests from
150/150 discovered Node test files.

The improvement concerns test execution scope, not
100% source-code coverage.

### 3. Governed operational-to-analytical data

The platform implements deterministic event identity,
schema validation, ingestion outcomes, transactional
persistence, reconciliation, dbt models and metadata
governance.

The accepted G12.4 controlled demonstration verified:

| Evidence | Result |
| --- | --- |
| Canonical PostgreSQL migrations | 17/17 |
| Persisted synthetic analytical events | 9 |
| Duplicate handling | 1 duplicate attempt |
| Conflict handling | 1 conflicting attempt |
| Invalid-event rejection | PASS |
| dbt models | 20 |
| dbt model organization | 10 staging, 4 intermediate, 6 marts |
| Operational-to-analytical parity | PASS |
| Extracted metadata assets | 232 |
| Extracted lineage edges | 194 |
| Identical-snapshot governance comparison | PASS, no drift |
| One-shot Prometheus metric exposition | PASS |
| Disposable PostgreSQL cleanup | PASS |

These measurements belong to a scoped local QA run,
not a measured production workload.

## Reviewer navigation

1. [Architecture and runtime ownership](ARCHITECTURE.md)
2. [Reproducible engineering demonstration](DEMO.md)
3. [Curated G12.4 evidence](demo-evidence.json)
4. [Full engineering case study](ENGINEERING_CASE_STUDY.md)
5. [Architecture decision records](adr/README.md)
6. [CI regression runner](../scripts/run_node_tests.js)
7. [Repository README](../README.md)

## Important limitations

- Live Gemini inference and Google Cloud SDP acceptance: NOT_RUN.
- Actual public cloud deployment: NOT_VERIFIED.
- Production paging: NOT_VERIFIED.
- Production throughput and uptime: NOT_MEASURED.
- Real-student learning outcomes: NOT_ESTABLISHED.
- Go governance HTTP deployment: NOT_VERIFIED.
- Controlled idle rendering performance is not a GPU
  benchmark or production-load test.

The project's engineering evidence demonstrates implemented
mechanisms and tested contracts, not commercial production
experience or professional seniority.
