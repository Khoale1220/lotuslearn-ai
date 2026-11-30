# LotusLearn AI - Engineering case study

## 1. Problem

Educational assessment systems must convert heterogeneous student work
into reliable instructional evidence while protecting sensitive data.
Model-generated output alone cannot establish numerical correctness,
valid relationships or durable transaction outcomes.

LotusLearn separates model-assisted reasoning from deterministic
contracts and data engineering mechanisms.

## 2. Design decisions

| Engineering concern | Implementation strategy |
| --- | --- |
| Input reliability | Bounded API contracts and deterministic validation |
| Sensitive data | Pre-AI privacy boundary and privacy-oriented event contracts |
| Event identity | Canonical payloads and deterministic SHA-256 event IDs |
| Persistence | PostgreSQL transactions and versioned migrations |
| Retry safety | Idempotent replay and conflict detection |
| Analytical correctness | Authoritative SQL, dbt models and parity checks |
| Governance | Validated metadata snapshots, drift and lineage impact |
| Operational reliability | Execution ledger, recovery and backfill contracts |
| Runtime ownership | JavaScript orchestration, Python data/AI execution, Go queries |

The [architecture decisions](adr/README.md) record the rationale and
trade-offs for the existing foundation.

## 3. Case A - Durable intervention acknowledgement

A request can commit successfully before its acknowledgement reaches
the caller. Treating a transport failure as proof of database rollback
can cause duplicate operations or incorrect UI state.

The persistence contract preserves the original operation identity and
canonical payload across a retry. A successful replay returns the
existing operation without modifying its persisted timestamp.

Controlled release verification used real Chrome, a Python persistence
process and isolated PostgreSQL.

| Scenario | Observed result |
| --- | --- |
| First valid command | HTTP 201 |
| Exact replay | HTTP 200 |
| Same key with conflicting payload | HTTP 409 |
| Invalid input | HTTP 400 |
| Final operation row count | 1 |
| Duplicate operation rows | 0 |
| Original persisted timestamp | Unchanged |

The release also exercised a malformed post-commit acknowledgement
followed by a same-session UI retry, and verified compatibility with a
controlled legacy-row scenario.

These observations concern synthetic QA records. They do not imply
exactly-once network delivery or a distributed transaction guarantee.

## 4. Case B - Restoring CI regression coverage

The architecture audit discovered a discrepancy between the configured
CI test command and the repository's full Node test inventory.

Before remediation, `npm test` explicitly named four test files, although
the separately executed release regression contained 150 files.

The correction introduced Git-based test discovery, explicit Python
runtime configuration, sequential execution, an isolated PostgreSQL 18
CI service and fail-closed test acceptance.

| Measure | Before | Accepted after remediation |
| --- | ---: | ---: |
| Directly selected / discovered test files | 4 | 150 |
| Full Node test count verified on GitHub | Not established by the old npm command | 1,322 |
| Dedicated Node CI database preflight | Not configured by the old Node job | Passed |

The number of files included by the test command increased 37.5 times.
This is a test-execution-scope improvement, not a code-coverage metric.

The actual execution markers were accepted on both PR #58 and its
merged main baseline.

Implementation: [full Node test runner](../scripts/run_node_tests.js)
and [CI workflow](../.github/workflows/ci.yml).

## 5. Case C - Governed operational and analytical data

The data engineering foundation includes:

- Deterministic analytical event production and schema validation.
- Duplicate, conflict and rejection handling.
- PostgreSQL migration integrity and transaction contracts.
- An execution ledger, recovery audit and backfill lifecycle.
- Dataset reconciliation, quality evaluation and execution correlation.
- A 20-model dbt analytical layer.
- Metadata snapshot integrity, lineage impact and durable decision history.

The transformation workflow checks dbt parsing, compilation, builds,
tests and operational-to-analytical parity.

The governance workflow evaluates candidate metadata against a trusted
baseline on pull requests.

These mechanisms demonstrate correctness and change-control practices;
they do not establish production data volumes or real-user outcomes.

## 6. Release evidence

| Evidence | Result | Scope |
| --- | --- | --- |
| Full Node regression | 1,322/1,322 | GitHub PR #58 and merged main |
| Node test inventory | 150/150 | Full regression runner |
| Full local Python regression | 681/681 | Earlier accepted PR #57 runtime tree |
| Corrective Python ACK tests | 12/12 | Test-only lint remediation |
| PostgreSQL migrations | 17/17 | Isolated release runtime |
| Frontend assets | 6/6 | Earlier production-bundle smoke |
| Browser manual acceptance | 12/12 | User-confirmed checks |
| Controlled idle measurements | 8/8 windows | Four RETRO/HD runs |
| Idle frame rate | Approximately 60 FPS | Controlled local environment |

The controlled idle acceptance used a 55 FPS minimum, p95 frame
interval limit of 22 ms and maximum interval below 50 ms. All eight
windows passed. No GPU execution time was measured.

The historical local Python regression was accepted before the
test-only Ruff remediation. It is not presented as a newly executed
681-case local run on the documentation branch.

Public Git provenance, subject to repository access:

- [PR #57 - feature release](https://github.com/Khoale1220/lotuslearn-ai/pull/57)
- [PR #57 merge](https://github.com/Khoale1220/lotuslearn-ai/commit/b1adf31dae9864c890ac4463606007f0c3cd9f09)
- [PR #58 - full CI coverage](https://github.com/Khoale1220/lotuslearn-ai/pull/58)
- [PR #58 merge](https://github.com/Khoale1220/lotuslearn-ai/commit/e448e2c895239fa12998454ed03366e7aad8b341)

Detailed local QA artifacts are retained separately. They are not
represented as public repository artifacts.

## 7. Trade-offs and remaining limitations

- Python subprocess boundaries make ownership explicit but introduce
  process-startup overhead and configuration requirements.
- SQLite supports hermetic analytical work; it is not a replacement
  for PostgreSQL-specific transaction and persistence semantics.
- The full regression command requires a disposable PostgreSQL test
  database. Its configuration guard is not a substitute for proving
  container ownership in every environment.
- The default monitoring stack does not deliver external production alerts.
- Go query functionality is not evidence of an independently deployed
  HTTP service.
- Live cloud provider acceptance and actual cloud deployment are pending.
- The controlled idle benchmark is not a production load test.
- Real educational effectiveness and longitudinal learner analytics
  require separate research and privacy-preserving evaluation.

## 8. Reproduction

Start with the [README](../README.md) and the
[architecture guide](ARCHITECTURE.md).

The G12.4 scoped synthetic-data runtime demonstration passed against
the documented Git baseline. It exercised PostgreSQL migrations,
ingestion, dbt transformation and parity, metadata governance and
Prometheus-compatible metrics.

See the [reproducible demonstration](DEMO.md) and its curated
evidence summary. This is local QA evidence, not proof of a cloud
deployment, production load or real-user outcomes.
