# LotusLearn AI - Reusable QA Infrastructure

## Purpose

Run repeatable local QA in isolated Linux containers without
changing the original Git worktree or connecting to an existing
application database.

The infrastructure supports Snapshot and Full modes.

## Prerequisites

- Windows PowerShell or compatible PowerShell environment
- Git
- Docker with Linux container support
- Local Node 22 Bookworm and PostgreSQL 18 images
- Internet access for dependency installation during Full mode
- Sufficient disk space for temporary snapshots and dependencies

The runtime uses Node.js 22, npm 10.9.9 and Python 3.11.

## Bootstrap the reusable runtime

Run the following from the repository root.

If the required base images are missing, obtain them using:

    docker pull node:22-bookworm-slim
    docker pull postgres:18

Build the runtime:

    $hash = (Get-FileHash scripts/qa/Dockerfile -Algorithm SHA256).Hash.ToLowerInvariant()
    $image = "lotuslearn-qa-runtime:qa01-" + $hash.Substring(0,12)
    docker build --pull=false --label "org.lotuslearn.qa.dockerfile-sha256=$hash" --tag $image scripts/qa

The Dockerfile verifies the expected npm and Python versions.
The image tag and label identify the Dockerfile recipe, not
an immutable digest of all upstream dependencies.

## Snapshot mode

For a clean worktree or supported unstaged changes:

    .\scripts\qa\Invoke-LotusLearnQa.ps1 -Mode Snapshot

Snapshot mode reconstructs a temporary Git repository and verifies
the expected change set and changed-file Git blob identities.

It does not install project dependencies or start PostgreSQL.

## Full mode

For a clean worktree:

    .\scripts\qa\Invoke-LotusLearnQa.ps1 -Mode Full

To enforce an expected regression test count:

    .\scripts\qa\Invoke-LotusLearnQa.ps1 -Mode Full -ExpectedTests 1770

The expected count is optional and must be updated when the
repository intentionally adds or removes tests.

## Approved untracked files

Explicitly declare new source files that belong in the snapshot.

Example:

    $files = @("scripts/qa/README.md")
    .\scripts\qa\Invoke-LotusLearnQa.ps1 -Mode Full -IncludeUntracked $files

The list must match the actual non-ignored untracked files.

The orchestrator intentionally rejects staged changes, tracked
deletions, unsupported paths and unapproved untracked files.

Ignored files are not copied into the snapshot.

## Full QA lifecycle

1. Validate the source worktree and runtime image.
2. Export a Git bundle, patch and approved new files.
3. Reconstruct the repository inside an isolated workspace.
4. Install Node dependencies using npm ci.
5. Create a Python virtual environment and install pipelines.
6. Create a disposable PostgreSQL 18 database.
7. Verify the database identity and initialize canonical migrations.
8. Verify migration idempotency.
9. Run lint and the zero-TypeScript gate.
10. Run full Node regression and production build.
11. Verify source integrity and clean up temporary resources.
12. Write the final certification report.

The ordering above describes the logical gates; lint and the
initial zero-TypeScript gate execute before database migrations.

## Database isolation

Full mode creates a fresh lotuslearn_test database.

The QA database container does not publish a Windows host port.
The test runner shares the isolated database network namespace
and uses the internal loopback address on port 5432.

Existing application databases and containers are not intended
to be modified by this workflow.

Canonical database safety guards remain enabled.

Do not replace the generated QA database URL with a production URL.

## Evidence and reports

Each execution creates a session evidence directory under TEMP.

Typical artifacts:

- report.json: versioned certification report
- full.log: Full mode execution output
- regression.log: persistent Node regression output

Snapshot mode does not produce Full mode regression logs.

The JSON report records the final verdict, source metadata,
runtime image identity, gate statuses and evidence hashes.

Gate statuses:

- PASS: the check completed successfully.
- FAIL: the check did not complete successfully.
- NOT_RUN: the check was not reached or was not applicable.

A successful test run alone does not imply successful cleanup.

Inspect the final report verdict before approving any release.

## Defensive test suite

Run:

    .\scripts\qa\Test-LotusLearnQa.ps1

The suite uses a disposable Git fixture repository.

Coverage includes:

- Clean worktree and unstaged changes
- Approved and unapproved untracked files
- Staged changes and tracked deletions
- Ignored file rejection
- Simulated runtime failure
- Simulated source tampering
- Simulated cleanup failure
- Missing Full mode evidence

The fixture creates a temporary local commit.
It does not push to a remote repository.

## Troubleshooting

If the runtime image is unavailable, bootstrap it using
the Dockerfile above.

If the database guard rejects the connection, inspect the
generated QA environment rather than weakening the guard.

If the runner reports unsupported Git state, review the
working tree before proceeding.

If cleanup fails, inspect session-owned Docker resources.
Do not use global Docker prune commands to resolve the issue.

Preserve report.json and relevant logs when investigating errors.

## Security and operational limitations

- Only execute trusted repository source and dependencies.
- Dependency bootstrap requires network access.
- Full QA execution uses an isolated database network namespace.
- Source verification covers Git state and changed-file hashes.
- It does not guarantee detection of every transient modification.
- The Dockerfile base tag and Python dependency resolution are not
  fully pinned to immutable upstream artifacts.
- Log redaction covers known QA credentials and PostgreSQL URLs,
  not every possible secret.
- Concurrent execution and forced process termination are not
  comprehensively certified.
- Evidence creation cannot be guaranteed after power loss.
- Anonymous database-volume removal relies on Docker cleanup.
- Local QA does not replace independent GitHub CI.
- Local QA does not replace real-browser visual acceptance.
- Evidence directories are retained under TEMP for inspection.

## Release policy

Do not commit or merge a milestone with unresolved quality gates.

Verify the source scope, QA verdict, evidence integrity and
independent GitHub CI before merging.

Maintain the zero-TypeScript repository policy.
