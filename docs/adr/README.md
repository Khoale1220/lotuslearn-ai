# Architecture decision records

This index preserves historical decision documents and their original
filenames. Use the index identifier when referencing a decision.

Two historical records were assigned number 002. The aliases 002A and
002B disambiguate them without renaming files, changing historical
headings or breaking existing links.

| Index ID | Decision record |
| --- | --- |
| 001 | [ADR 001: Pre-AI Privacy Sanitization Boundary](001-pre-ai-privacy-boundary.md) |
| 002A | [ADR 002: Deterministic Validation Over Model Calculation](002-deterministic-validation-over-model-calculation.md) |
| 002B | [ADR 002: PostgreSQL Durable Persistence Implementation](002-postgresql-durable-persistence.md) |
| 003 | [ADR 003: Server-Side Rate Limiting and Bounded API Contracts](003-server-side-rate-limiting-and-input-contracts.md) |
| 004 | [ADR 004: PostgreSQL Concurrency, Migration Integrity, and Failure Recovery](004-postgresql-concurrency-and-migration-integrity.md) |
| 005 | [ADR 005: Analytical Transformation and Data Quality Layer](005-analytical-transformation-and-quality-layer.md) |
| 006 | [ADR 006: Metadata Snapshot Integrity Contract and Deserialization Verification](006-metadata-snapshot-integrity-and-deserialization-verification.md) |
| 007 | [ADR 007: Metadata Drift Classification and Lineage Impact Analysis](007-metadata-drift-classification-and-lineage-impact.md) |
| 008 | [ADR 008: Durable Metadata History](008-durable-metadata-history.md) |

For current runtime boundaries, see the
[architecture guide](../ARCHITECTURE.md). Existing ADRs describe their
original decision context and should not be interpreted as a complete
inventory of later implementation changes.
