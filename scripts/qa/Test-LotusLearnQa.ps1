[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"

$sourceRoot = (
    Resolve-Path (Join-Path $PSScriptRoot "..\..")
).Path

$sandbox = Join-Path $env:TEMP (
    "llqa-defensive-" +
    [guid]::NewGuid().ToString("N")
)

$fixture = Join-Path $sandbox "repo"
$fixtureQa = Join-Path $fixture "scripts\qa"
$fixtureRunner = Join-Path $fixtureQa "Invoke-LotusLearnQa.ps1"

$created = $false
$completed = [System.Collections.Generic.List[string]]::new()

function Assert-Test {
    param([bool]$Condition, [string]$Message)

    if (-not $Condition) {
        throw $Message
    }
}

function Write-TextFile {
    param([string]$Path, [string]$Content)

    [IO.File]::WriteAllText(
        $Path,
        $Content,
        [Text.UTF8Encoding]::new($false)
    )
}

function Fixture-Git {
    param([string[]]$Arguments)

    & git -C $fixture @Arguments | Out-Host

    if ($LASTEXITCODE -ne 0) {
        throw "FIXTURE_GIT_FAILED: $($Arguments[0])"
    }
}

function Invoke-Case {
    param(
        [string]$Name,
        [scriptblock]$Action,
        [string]$ExpectedError = "",
        [hashtable]$ExpectedGates = @{}
    )

    Write-Host "`n=== TEST: $Name ===" -ForegroundColor Cyan

    $previous = @(
        Get-ChildItem -LiteralPath $env:TEMP `
            -Directory `
            -Filter "llqa-snapshot-*-evidence" |
            Select-Object -ExpandProperty FullName
    )

    $caught = $null

    try {
        & $Action | Out-Host
    }
    catch {
        $caught = $_
    }

    if ($ExpectedError) {

        Assert-Test ($null -ne $caught) `
            "EXPECTED_FAILURE_NOT_OBSERVED: $Name"

        Assert-Test (
            $caught.Exception.Message.Contains($ExpectedError)
        ) "UNEXPECTED_FAILURE: $caught"

        $expectedVerdict = "FAIL"

    } else {

        if ($caught) {
            throw $caught
        }

        $expectedVerdict = "PASS"
    }

    $newEvidence = @(
        Get-ChildItem -LiteralPath $env:TEMP `
            -Directory `
            -Filter "llqa-snapshot-*-evidence" |
            Where-Object {
                $_.FullName -notin $previous
            }
    )

    Assert-Test ($newEvidence.Count -eq 1) `
        "EVIDENCE_DIRECTORY_COUNT_MISMATCH"

    $reportPath = Join-Path `
        $newEvidence[0].FullName "report.json"

    Assert-Test (
        Test-Path -LiteralPath $reportPath -PathType Leaf
    ) "REPORT_NOT_FOUND"

    $report = Get-Content `
        -LiteralPath $reportPath -Raw |
        ConvertFrom-Json

    Assert-Test (
        $report.schemaVersion -eq 1 -and
        $report.mode -eq "Snapshot" -and
        $report.verdict -eq $expectedVerdict
    ) "REPORT_CONTRACT_MISMATCH: $Name"

    foreach ($gate in $ExpectedGates.Keys) {

        Assert-Test (
            $report.gates.$gate -eq $ExpectedGates[$gate]
        ) "GATE_MISMATCH: $Name / $gate"
    }

    [void]$completed.Add($Name)

    Write-Host "TEST_PASS=$Name" -ForegroundColor Green
    Write-Host "REPORT=$reportPath"
}

function Invoke-MockedQa {
    param(
        [ValidateSet(
            "RuntimeFailure",
            "SourceTamper",
            "CleanupFailure"
        )]
        [string]$Scenario
    )

    # All Docker commands in this scope are synthetic.
    # No real Docker resource is created or removed.

    function docker {

        $argv = @($args)

        switch ($argv[0]) {

            "image" {

                if ($argv[1] -ne "inspect") {
                    throw "UNEXPECTED_MOCK_IMAGE_COMMAND"
                }

                if ($Scenario -eq "RuntimeFailure") {
                    throw "INJECTED_RUNTIME_FAILURE"
                }

                $global:LASTEXITCODE = 0
                $imageJson
            }

            "run" {

                if ($Scenario -eq "SourceTamper") {

                    Write-TextFile `
                        -Path (Join-Path $fixture "tracked.txt") `
                        -Content "tampered`n"
                }

                $global:LASTEXITCODE = 0
            }

            "ps" {

                $global:LASTEXITCODE = 0

                if ($Scenario -eq "CleanupFailure") {

                    # Synthetic container ID.
                    # Never sent to the real Docker executable.

                    "000000000001"
                }
            }

            "rm" {

                if ($Scenario -eq "CleanupFailure") {
                    throw "INJECTED_CONTAINER_CLEANUP_FAILURE"
                }

                throw "UNEXPECTED_MOCK_REMOVE_COMMAND"
            }

            default {
                throw "UNEXPECTED_MOCK_DOCKER_COMMAND"
            }
        }
    }

    & $fixtureRunner -Mode Snapshot
}

try {
    Write-Host "=== LOTUSLEARN QA DEFENSIVE TESTS ==="

    $dockerfileHash = (
        Get-FileHash `
            -LiteralPath (Join-Path $PSScriptRoot "Dockerfile") `
            -Algorithm SHA256
    ).Hash.ToLowerInvariant()

    $image = "lotuslearn-qa-runtime:qa01-" +
        $dockerfileHash.Substring(0,12)

    $imageJson = (
        @(docker image inspect $image) -join "`n"
    )

    Assert-Test ($LASTEXITCODE -eq 0) `
        "QA_RUNTIME_IMAGE_UNAVAILABLE"

    New-Item -ItemType Directory `
        -Path $sandbox | Out-Null

    $created = $true

    New-Item -ItemType Directory `
        -Path $fixtureQa -Force | Out-Null

    $files = @(
        ".gitattributes"
        "Dockerfile"
        "Invoke-LotusLearnQa.ps1"
        "prepare-snapshot.sh"
        "verify-runtime.sh"
        "full-mode.ps1"
        "full-container.sh"
        "qa-report.ps1"
    )

    foreach ($file in $files) {

        [IO.File]::Copy(
            (Join-Path $PSScriptRoot $file),
            (Join-Path $fixtureQa $file),
            $false
        )
    }

    $tracked = Join-Path $fixture "tracked.txt"
    $candidate = Join-Path $fixture "candidate.txt"
    $ignored = Join-Path $fixture "private.env"

    Write-TextFile $tracked "baseline`n"

    Write-TextFile `
        (Join-Path $fixture ".gitignore") `
        "private.env`n"

    $hooks = Join-Path $sandbox "empty-hooks"
    New-Item -ItemType Directory -Path $hooks |
        Out-Null

    $emptyIgnore = Join-Path $sandbox "empty-ignore"
    Write-TextFile $emptyIgnore ""

    Fixture-Git @("init", "-b", "qa-fixture")
    Fixture-Git @("config", "--local", "user.name", "QA Fixture")
    Fixture-Git @("config", "--local", "user.email", "qa@example.invalid")
    Fixture-Git @("config", "--local", "commit.gpgsign", "false")
    Fixture-Git @("config", "--local", "core.autocrlf", "false")
    Fixture-Git @("config", "--local", "core.hooksPath", $hooks)
    Fixture-Git @("config", "--local", "core.excludesFile", $emptyIgnore)

    Fixture-Git @(
        "add", "--",
        ".gitignore",
        "tracked.txt",
        "scripts/qa"
    )

    Fixture-Git @(
        "commit", "-m",
        "test: create disposable QA fixture"
    )

    Write-Host "ISOLATED_GIT_FIXTURE=PASS"

    $successGates = @{
        sourcePreflight = "PASS"
        runtimeIdentity = "PASS"
        snapshotExport = "PASS"
        execution = "PASS"
        sourceIntegrity = "PASS"
        containerCleanup = "PASS"
        snapshotCleanup = "PASS"
        workspaceCleanup = "NOT_RUN"
    }

    $rejectionGates = @{
        sourcePreflight = "FAIL"
        execution = "NOT_RUN"
        containerCleanup = "NOT_RUN"
        sourceIntegrity = "NOT_RUN"
    }

    # 01: Clean worktree.

    Invoke-Case `
        -Name "CLEAN_WORKTREE" `
        -ExpectedGates $successGates `
        -Action {
            & $fixtureRunner -Mode Snapshot
        }

    # 02: Tracked but unstaged modification.

    Write-TextFile $tracked "modified`n"

    Invoke-Case `
        -Name "UNSTAGED_MODIFICATION" `
        -ExpectedGates $successGates `
        -Action {
            & $fixtureRunner -Mode Snapshot
        }

    Write-TextFile $tracked "baseline`n"

    # 03: Explicitly approved new file.

    Write-TextFile $candidate "approved candidate`n"

    Invoke-Case `
        -Name "APPROVED_UNTRACKED_FILE" `
        -ExpectedGates $successGates `
        -Action {
            & $fixtureRunner `
                -Mode Snapshot `
                -IncludeUntracked @("candidate.txt")
        }

    # 04: Same file without approval.

    Invoke-Case `
        -Name "UNAPPROVED_UNTRACKED_FILE" `
        -ExpectedError "UNTRACKED_APPROVAL_MISMATCH" `
        -ExpectedGates $rejectionGates `
        -Action {
            & $fixtureRunner -Mode Snapshot
        }

    Remove-Item -LiteralPath $candidate

    # 05: Staged modification.

    Write-TextFile $tracked "staged change`n"

    Fixture-Git @("add", "--", "tracked.txt")

    Invoke-Case `
        -Name "STAGED_CHANGE_REJECTED" `
        -ExpectedError "UNSUPPORTED_GIT_STATE" `
        -ExpectedGates $rejectionGates `
        -Action {
            & $fixtureRunner -Mode Snapshot
        }

    Fixture-Git @(
        "restore", "--staged", "--", "tracked.txt"
    )

    Write-TextFile $tracked "baseline`n"

    # 06: Deleted tracked file.

    Remove-Item -LiteralPath $tracked

    Invoke-Case `
        -Name "TRACKED_DELETION_REJECTED" `
        -ExpectedError "UNSUPPORTED_GIT_STATE" `
        -ExpectedGates $rejectionGates `
        -Action {
            & $fixtureRunner -Mode Snapshot
        }

    Write-TextFile $tracked "baseline`n"

    # 07: Ignored file cannot be approved implicitly.

    Write-TextFile $ignored "DUMMY_TEST_VALUE=1`n"

    Invoke-Case `
        -Name "IGNORED_FILE_REJECTED" `
        -ExpectedError "UNTRACKED_APPROVAL_MISMATCH" `
        -ExpectedGates $rejectionGates `
        -Action {
            & $fixtureRunner `
                -Mode Snapshot `
                -IncludeUntracked @("private.env")
        }

    Remove-Item -LiteralPath $ignored

    # 08: Runtime failure after successful source preflight.

    Invoke-Case `
        -Name "RUNTIME_FAILURE_REPORTED" `
        -ExpectedError "INJECTED_RUNTIME_FAILURE" `
        -ExpectedGates @{
            sourcePreflight = "PASS"
            runtimeIdentity = "FAIL"
            execution = "NOT_RUN"
            sourceIntegrity = "PASS"
            containerCleanup = "NOT_RUN"
        } `
        -Action {
            Invoke-MockedQa -Scenario RuntimeFailure
        }

    # 09: Source changes during execution.

    Invoke-Case `
        -Name "SOURCE_TAMPERING_DETECTED" `
        -ExpectedError "QA_SOURCE_INTEGRITY_FAILED" `
        -ExpectedGates @{
            sourcePreflight = "PASS"
            execution = "PASS"
            sourceIntegrity = "FAIL"
            containerCleanup = "PASS"
            snapshotCleanup = "PASS"
        } `
        -Action {
            Invoke-MockedQa -Scenario SourceTamper
        }

    Write-TextFile $tracked "baseline`n"

    # 10: Container cleanup failure must block PASS.

    Invoke-Case `
        -Name "CLEANUP_FAILURE_BLOCKS_PASS" `
        -ExpectedError "QA_CLEANUP_FAILED" `
        -ExpectedGates @{
            sourcePreflight = "PASS"
            execution = "PASS"
            sourceIntegrity = "PASS"
            containerCleanup = "FAIL"
            snapshotCleanup = "PASS"
        } `
        -Action {
            Invoke-MockedQa -Scenario CleanupFailure
        }

    # 11: Full certification without required evidence.

    Write-Host "`n=== TEST: MISSING_FULL_EVIDENCE ==="

    . (Join-Path $PSScriptRoot "qa-report.ps1")

    $missingEvidence = Join-Path $sandbox "missing-evidence"

    New-Item -ItemType Directory `
        -Path $missingEvidence | Out-Null

    $syntheticReport = [ordered]@{
        schemaVersion = 1
        mode = "Full"
        verdict = "PASS"
        expectedTests = 1770
    }

    Write-QaReport `
        -Report $syntheticReport `
        -Directory $missingEvidence

    $result = Get-Content `
        -LiteralPath (Join-Path $missingEvidence "report.json") `
        -Raw | ConvertFrom-Json

    Assert-Test (
        $result.verdict -eq "FAIL" -and
        $result.fullEvidenceValidation -eq "FAIL"
    ) "MISSING_EVIDENCE_FALSE_POSITIVE"

    [void]$completed.Add("MISSING_FULL_EVIDENCE")

    Write-Host "TEST_PASS=MISSING_FULL_EVIDENCE" `
        -ForegroundColor Green

    $fixtureStatus = @(
        git -C $fixture status --porcelain=v1 -uall
    )

    Assert-Test (
        $LASTEXITCODE -eq 0 -and
        $fixtureStatus.Count -eq 0
    ) "FIXTURE_NOT_CLEAN"

    Assert-Test ($completed.Count -eq 11) `
        "DEFENSIVE_TEST_COUNT_MISMATCH"

}
finally {

    if ($created) {

        Remove-Item `
            -LiteralPath $sandbox `
            -Recurse -Force `
            -ErrorAction Stop

        Assert-Test (
            -not (Test-Path -LiteralPath $sandbox)
        ) "FIXTURE_CLEANUP_FAILED"

        Write-Host "FIXTURE_CLEANUP=PASS" `
            -ForegroundColor Green
    }
}

Write-Host "`n=== DEFENSIVE TEST SUMMARY ==="

foreach ($name in $completed) {
    Write-Host "PASS | $name"
}

Write-Host "QA_DEFENSIVE_TESTS=$($completed.Count)/11"
Write-Host "QA_DEFENSIVE_SUITE=PASS" -ForegroundColor Green
