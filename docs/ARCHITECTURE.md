# LotusLearn AI - Architecture and data flow

## Purpose and boundaries

LotusLearn is an educational assessment and data engineering platform.
It separates model-assisted reasoning from deterministic validation,
transactional persistence and analytical computation.

The accepted architecture is a multi-runtime application with explicit
process boundaries, not a claim of independently deployed microservices.

## Runtime ownership

| Component | Responsibility | Source |
| --- | --- | --- |
| React / Three.js | Teacher interaction and Classroom World | [Frontend](../src/) |
| Node API | HTTP routing, configuration and orchestration | [Routes](../server/routes/api.js) |
| Privacy boundary | Sanitization and provider selection | [Gateway](../server/services/privacyGateway.js) |
| Observer adapter | Node-to-Python process boundary | [Observer adapter](../server/services/pythonObserverAdapter.js) |
| Diagnosis adapter | Node-to-Python process boundary | [Diagnosis adapter](../server/services/pythonDiagnosisAdapter.js) |
| Python observer | Evidence extraction contract | [Observer service](../pipelines/src/lotuslearn_pipeline/observer_service.py) |
| Python diagnosis | Diagnostic result contract | [Diagnosis service](../pipelines/src/lotuslearn_pipeline/diagnosis_service.py) |
| Node strategy and verifier | Instructional recommendations and verification | [Coordinator](../server/services/pipelineCoordinator.js) |
| Python analytics | Event production and ingestion | [Pipeline package](../pipelines/) |
| PostgreSQL | Durable operational state | [Storage backend](../pipelines/src/lotuslearn_pipeline/postgres.py) |
| dbt | Analytical transformations | [Model directory](../analytics/models/) |
| Go | Governance domain and query repository | [Governance component](../services/governance-query/) |

## Assessment and analytical event flow

```mermaid
flowchart LR
    A["Student work"] --> B["Privacy gateway"]
    B --> C["Python observer"]
    C --> D["Python diagnosis"]
    D --> E["Node validation / strategy / verifier"]
    E --> F["Teacher review"]
    F -. analytical export .-> G["Python event producer"]
    G --> H["Schema / privacy validation"]
    H --> I[("Operational persistence")]
    I --> J["Authoritative metrics and analytics"]
```

The assessment and analytical ingestion paths are distinct concerns.
The diagram does not assert that every UI request synchronously persists
every analytical event.

The [analytical event schema](../contracts/analytical_event.schema.json)
defines the canonical event envelope. The Python
[event producer](../pipelines/src/lotuslearn_pipeline/analytical_event_producer.py)
and [ingestion gate](../pipelines/src/lotuslearn_pipeline/ingestion.py)
own deterministic event generation and validation.

## Teacher intervention transaction boundary

```mermaid
sequenceDiagram
    participant UI as Classroom World
    participant API as Node API
    participant PY as Python persistence CLI
    participant DB as PostgreSQL
    UI->>API: Canonical intervention command
    API->>PY: Validated command
    PY->>DB: Transactional insert or replay
    DB-->>PY: Canonical persisted record
    PY->>PY: Validate semantic acknowledgement
    PY-->>API: Commit outcome and acknowledgement
    API-->>UI: Created or replayed result
```

The sequence represents the successful persistence path. Errors must
remain explicit rather than being converted into successful UI states.

- A UUID and canonical payload identify a teacher intervention operation.
- An exact retry preserves operation identity.
- A conflicting payload is rejected.
- A valid acknowledgement is checked across the process boundary.
- A lost or malformed acknowledgement can require a retry even when the
  database transaction has already committed.
- Durable operation rows and persisted timestamps are not replaced by
  an exact replay.

Relevant implementations:

- [HTTP controller](../server/controllers/teacherInterventionController.js)
- [Node persistence bridge](../server/services/teacherInterventionBridge.js)
- [Python CLI](../pipelines/src/lotuslearn_pipeline/teacher_intervention_cli.py)
- [Python repository](../pipelines/src/lotuslearn_pipeline/teacher_interventions.py)
- [Database migration](../pipelines/src/lotuslearn_pipeline/migrations/postgres/0017_teacher_interventions.sql)

The `teacher_interventions` operation table is distinct from the existing
analytical `teacher_decisions` event history. The current dbt inventory
does not establish a mart sourced directly from `teacher_interventions`.

## Operational storage and analytics

```mermaid
flowchart TD
    OP[("PostgreSQL operational tables and views")]
    STG["10 staging models / views"]
    INT["4 intermediate models / views"]
    MART["6 mart models / tables"]
    OP --> STG
    STG --> INT
    STG --> MART
    INT --> MART
```

Representative model dependencies include:

| Analytical output | Upstream model |
| --- | --- |
| `mart_concept_prevalence` | `int_concept_prevalence` |
| `fct_ingestion_attempts` | `int_ingestion_reconciliation` |
| `fct_student_findings` | `stg_student_findings` |
| `fct_teacher_decisions` | `stg_teacher_decisions` |
| `dim_analysis_run` | `stg_analysis_runs` |
| `mart_run_quality` | Student appearances, ranked decisions, analysis runs, clusters and verifications |

The [dbt configuration](../analytics/dbt_project.yml) declares the
materialization strategy. Operational and analytical metrics are checked
for parity by the CI transformation workflow.

## Reliability and execution management

The PostgreSQL migration sequence establishes operational structures for
migration integrity, metadata history, execution tracking, recovery,
data-quality history, execution lineage, SLO windows, backfills, lease
fencing and cancellation.

Source entry points:

- [Execution ledger](../pipelines/src/lotuslearn_pipeline/execution_ledger.py)
- [Tracked execution](../pipelines/src/lotuslearn_pipeline/execution_runtime.py)
- [Recovery](../pipelines/src/lotuslearn_pipeline/execution_recovery.py)
- [Backfill orchestration](../pipelines/src/lotuslearn_pipeline/backfill.py)
- [Dataset lineage](../pipelines/src/lotuslearn_pipeline/dataset_lineage.py)
- [Data reconciliation](../pipelines/src/lotuslearn_pipeline/data_quality_reconciliation.py)

These are implemented mechanisms and tested contracts. They do not
establish production throughput or operational SLO attainment.

## Metadata governance

```mermaid
flowchart LR
    A["PostgreSQL metadata"] --> C["Canonical snapshot"]
    B["dbt manifest"] --> C
    C --> D["Integrity validation"]
    D --> E["Snapshot comparison"]
    E --> F["Drift and lineage impact"]
    F --> G["Governance policy"]
    G --> H[("Decision history")]
```

The PR governance gate compares trusted baseline and candidate metadata
in isolated environments. Snapshot integrity, drift classification and
policy evaluation are separate responsibilities.

See [metadata extraction](../pipelines/src/lotuslearn_pipeline/metadata.py),
[drift](../pipelines/src/lotuslearn_pipeline/metadata_drift.py),
[policy](../pipelines/src/lotuslearn_pipeline/metadata_policy.py)
and the [CI gate](../pipelines/src/lotuslearn_pipeline/metadata_ci_gate.py).

## Observability

The optional monitoring stack reads execution-health state through the
Python exporter and exposes metrics to Prometheus. Alertmanager supports
alert routing, but the default receiver is local-noop.

See [monitoring integration](../monitoring/INTEGRATION.md) and
[monitoring reliability](../monitoring/RELIABILITY.md).

## Acceptance boundaries

The accepted release demonstrates automated tests, controlled browser
checks and a scoped production-bundle persistence smoke test. Live cloud
deployment, real workload capacity, production paging and real-student
outcomes are outside the accepted scope.

See the [engineering case study](ENGINEERING_CASE_STUDY.md) and
[deployment guardrails](DEPLOYMENT.md).
