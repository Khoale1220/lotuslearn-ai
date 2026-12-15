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

## Engineering case studies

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

### 4. Automated browser QA and defensive resource ownership

**Certified V6 outcome (13 December 2026)**

The exact V6 worktree completed local QA-02 certification on 13 December 2026 (87I-V6-C-R1). This is not a GitHub CI, merge, production or release approval.

- Full local Node regression: 1,907/1,907 tests across 228 canonical files.
- Automated browser acceptance: ten modes, 150 gates and 133 screenshots.
- Reproducible snapshot transport remediation and interruption recovery.
- Final local closure: 77/77 checks with 952 indexed evidence payloads.

Six browser modes were recovered from revalidated native PASS evidence (original process exit codes unavailable); four were freshly executed after resume. Screenshot hashes and dimensions were checked, not pixel equivalence. No fresh standalone Python regression was executed for V6.

**Earlier QA-02 development evidence (historical)**

QA-02 demonstrates local automated browser acceptance and failure-path
engineering across observer ownership, CDP transport and isolated
Docker application lifecycle.

- Earlier accepted local regression: 1,785/1,785 Node tests across
  222 files, with ten application browser modes and 150 gates (87F).
- Intermediate installed targeted regression: 121/121 tests (87H-D3A).
- Real Docker/Chrome acceptance: positive startup, deliberate readiness
  mismatch, verified cleanup and default smoke 12/12 gates (87H-D3B).
- Intermediate V4 discovery: 227 Node test files; projected Full regression
  1,901 tests, pending execution.

These are controlled local engineering results, not a new GitHub CI
result, production deployment or claim of commercial scale. At that
intermediate checkpoint, QA-02 still required fresh full-suite and
all-mode acceptance; V6 has since completed the local scope.

See [Case D in the engineering case study](ENGINEERING_CASE_STUDY.md)
and the [QA guide](../scripts/qa/README.md).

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
