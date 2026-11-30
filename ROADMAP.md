# LotusLearn - Roadmap

## Current accepted release - November 2026

- PR #57: Classroom World, teacher intervention persistence and release
  runtime acceptance.
- PR #58: full Node CI test discovery and PostgreSQL isolation.
- Verified main baseline: `e448e2c895239fa12998454ed03366e7aad8b341`.
- Full Node CI regression: 1,322/1,322 across 150 files.
- G12.2-G12.3 architecture documentation and case study: accepted.
- G12.4 runtime and reproduction documentation: local acceptance
  PASS, committed and pushed on the portfolio documentation branch.
- G12.5 recruiter-facing portfolio and career materials: prepared
  for final review.
- Next: final portfolio PR, applicable CI, merge and release tag.

### Remaining work

- Review G12.5 career materials and the final public portfolio presentation.
- Complete the portfolio presentation and final documentation review.
- Submit the documentation release through the existing CI gates.
- Separately evaluate live cloud providers and deployment readiness.
- Configure and verify production monitoring receivers only when needed.
- Review preserved legacy workspace differences before any cleanup.

The original planning sections below are retained as historical context.
For the current implemented architecture, see
[Architecture and data flow](docs/ARCHITECTURE.md).


## Now (Current Hardened Baseline)

- **Pre-AI Privacy Boundary**: Dual-mode privacy gateway utilizing Google Cloud Sensitive Data Protection (REST API v2 via Application Default Credentials) in production and a deterministic regex sanitizer in development/test.
- **Fail-Closed Verification**: Conservative verification model requiring all atomic checks (coverage, cluster arithmetic, group partition, and evidence validation) to pass before certifying analysis.
- **Inference Protection & Rate Limiting**: In-memory fixed-window rate limiter middleware enforcing 20 req/min limits on expensive inference endpoints (`/api/analyze`, `/api/analyze-stream`, `/api/verify`, `/api/intervention/adjust`) with HTTP 429 and standard headers.
- **Hardened API Data Contracts**: Bounded Zod schemas enforcing strict string limits (learning objective: 1,000 chars; rubric: 4,000 chars; student text: 10,000 chars; cohort: 100 submissions), rejecting empty work, and strictly restricting image MIME types to `image/jpeg` and `image/png`.
- **Restored Teacher Notes**: Full schema preservation of contextual teacher notes (`teacherNotes`, max 2,000 chars) through the API boundary into observation and diagnosis prompts.
- **Zero-PII Client Persistence**: Browser `localStorage` caches only derived, de-identified evidence; raw student text, unredacted identities, and uploaded images are permanently discarded.
- **Stage-Aware Reliability**: Tiered model routing (Gemini 3.8 Flash $\to$ 3.6 Flash $\to$ 3.5 Flash-Lite) with timeout abort controllers and model cooldown registry to survive transient provider issues.
- **Production Server & Hygiene**: Compiled production server running Node 22 with ESM static asset delivery, `/healthz` liveness check, and strictly npm package management (zero `bun.lock`).
- **Durable Relational Persistence (DE-02A & DE-02B Completed)**: Production PostgreSQL 18 persistence via Psycopg 3 with strict foreign keys, native `JSONB`, `TIMESTAMPTZ`, versioned SQL migrations (`0001_initial.sql`, `0002_reliability_hardening.sql`), advisory lock concurrency controls (`pg_advisory_xact_lock`), SHA-256 migration checksum verification, bounded exponential backoff retries, fault injection rollback atomicity, and dual-backend SQLite/PostgreSQL parity.

## Next (Data Engineering & Metadata Governance)

- **Analytical Transformation and Data Quality Layer (DE-03 Completed)**: Governed dbt Core analytical modeling over PostgreSQL with staging, intermediate, and dimensional marts, deterministic metric reconciliation, automated data quality assertions, Zero-PII analytical validation, and CI-backed metadata artifact generation.
- **Metadata Catalog and Lineage Foundation (DE-04)**: Extract and normalize technical metadata from PostgreSQL and dbt, including schemas, tables, columns, data types, keys, model dependencies, lineage, ownership, descriptions, ingestion status, validation, retry, and monitoring behavior.
- **Structured Analytics Event Stream**: Schema-validated audit events emitted at each pipeline stage for analytical transformation and quality auditing.
- **Asynchronous Batch Processing**: Background queue architecture (e.g. BullMQ / Cloud Tasks) to support cohorts larger than 35 submissions without encountering HTTP client timeouts.
- **Standardized Ingestion Adapters**: Batch import modules for standard educational export formats (CSV roster imports, Google Classroom assignment submissions).
- **Offline Evaluation Suite**: Automated CI evaluation harness running weekly against frozen student test cohorts to measure precision, recall, and false-positive rates of misconception clustering.

## Later (Data Science & Longitudinal Learning Analytics)

- **Longitudinal Mastery Tracking [BLOCKED until a privacy-preserving stable learner identity exists]**: Analytical data warehouse models tracking student cognitive progression and recurring misconception resolution across instructional quarters and semesters. Currently, student identities are run-scoped pseudonyms ('Student 01') and cannot be linked across runs without a privacy-preserving stable identifier.
- **Curriculum Taxonomy Alignment**: Configurable mapping engines aligning diagnosed misconceptions to state and national standards (Common Core, NGSS, CEFR language competencies).
- **Educator Modification Rate Modeling**: Quantitative tracking of teacher edit frequency and dismissal patterns ($R_{\text{modification}}$) to continuously refine prompt grounding instructions and model routing policies.
- **District Multi-Tenant Governance**: Role-based access control (RBAC), district data retention policy enforcement, and aggregated departmental learning gap analytics.
