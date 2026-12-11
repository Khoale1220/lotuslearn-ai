[CmdletBinding()]
param(
    [ValidateSet("Snapshot", "Full")]
    [string]$Mode = "Snapshot",

    [string[]]$IncludeUntracked = @(),

    [ValidateRange(0,2147483647)]
    [int]$ExpectedTests = 0
)

$ErrorActionPreference = "Stop"

$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path

$session = "llqa-snapshot-" +
    [guid]::NewGuid().ToString("N").Substring(0,12)

$stage = Join-Path $env:TEMP $session
$label = "org.lotuslearn.qa.session=$session"

$stageCreated = $false
$dockerAttempted = $false
$failure = $null
$cleanupFailure = $null
$integrityFailure = $null

$before = $null
$after = $null
$imageId = $null

$started = [DateTime]::UtcNow.ToString("o")
$phase = "sourcePreflight"
$failedPhase = $null

$gates = [ordered]@{
    sourcePreflight = "NOT_RUN"
    runtimeIdentity = "NOT_RUN"
    snapshotExport = "NOT_RUN"
    execution = "NOT_RUN"
    sourceIntegrity = "NOT_RUN"
    containerCleanup = "NOT_RUN"
    workspaceCleanup = "NOT_RUN"
    snapshotCleanup = "NOT_RUN"
}

$evidenceDir = Join-Path $env:TEMP "$session-evidence"

. (Join-Path $PSScriptRoot "qa-report.ps1")

New-Item -ItemType Directory -Path $evidenceDir |
    Out-Null

function Invoke-QaGit {
    param([string[]]$Arguments)

    $output = @(& git @Arguments)

    if ($LASTEXITCODE -ne 0) {
        throw "GIT_FAILED: $($Arguments[0])"
    }

    $output
}

function Write-QaLines {
    param([string]$Path, [string[]]$Lines)

    $content = ""

    if ($Lines.Count -gt 0) {
        $content = ($Lines -join "`n") + "`n"
    }

    [IO.File]::WriteAllText(
        $Path,
        $content,
        [Text.UTF8Encoding]::new($false)
    )
}

function Assert-QaPath {
    param([string]$Path)

    if ($Path -notmatch '^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*$') {
        throw "UNSUPPORTED_PATH: $Path"
    }

    $cursor = $root

    foreach ($part in ($Path -split "/")) {

        if ($part -in @(".", "..", ".git")) {
            throw "UNSAFE_PATH: $Path"
        }

        $cursor = Join-Path $cursor $part
        $item = Get-Item -LiteralPath $cursor -Force

        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "REPARSE_POINT_NOT_SUPPORTED: $Path"
        }
    }

    if (-not (Test-Path -LiteralPath $cursor -PathType Leaf)) {
        throw "REGULAR_FILE_REQUIRED: $Path"
    }
}

function Get-QaState {

    $head = Invoke-QaGit @("rev-parse", "HEAD")
    $branch = Invoke-QaGit @("branch", "--show-current")

    if (-not $branch) {
        throw "NAMED_BRANCH_REQUIRED"
    }

    $status = @(
        Invoke-QaGit @(
            "--no-optional-locks",
            "-c", "core.safecrlf=false",
            "-c", "core.quotepath=false",
            "status", "--porcelain=v1", "-uall"
        )
    )

    $paths = @()
    $new = @()

    foreach ($line in $status) {

        if ($line.StartsWith(" M ")) {
            $paths += $line.Substring(3)
        }
        elseif ($line.StartsWith("?? ")) {
            $path = $line.Substring(3)
            $paths += $path
            $new += $path
        }
        else {
            throw "UNSUPPORTED_GIT_STATE: $line"
        }
    }

    if ((($new | Sort-Object) -join "`n") -cne
        (($IncludeUntracked | Sort-Object) -join "`n")) {
        throw "UNTRACKED_APPROVAL_MISMATCH"
    }

    $blobs = @()
    $hashes = @()

    foreach ($path in $paths) {

        Assert-QaPath $path

        $blob = Invoke-QaGit @(
            "-c", "core.safecrlf=false",
            "hash-object", "--", $path
        )

        $sha = (
            Get-FileHash -LiteralPath $path -Algorithm SHA256
        ).Hash

        $blobs += "$blob`t$path"
        $hashes += "$sha`t$path"
    }

    Invoke-QaGit @("diff", "HEAD", "--check") | Out-Null

    [pscustomobject]@{
        Head = $head
        Branch = $branch
        Status = $status
        NewFiles = $new
        Blobs = $blobs
        Hashes = $hashes
    }
}

Push-Location -LiteralPath $root

try {
    Write-Host "=== LOTUSLEARN QA | $Mode ==="

    $gates.sourcePreflight = "FAIL"
    $before = Get-QaState
    $gates.sourcePreflight = "PASS"

    Write-Host "SOURCE_PREFLIGHT=PASS"
    Write-Host "HEAD=$($before.Head)"
    Write-Host "BRANCH=$($before.Branch)"
    Write-Host "CHANGED_FILES=$($before.Status.Count)"

    $phase = "runtimeIdentity"
    $gates.runtimeIdentity = "FAIL"

    $dockerfileHash = (
        Get-FileHash `
            -LiteralPath "scripts/qa/Dockerfile" `
            -Algorithm SHA256
    ).Hash.ToLowerInvariant()

    $image = "lotuslearn-qa-runtime:qa01-" +
        $dockerfileHash.Substring(0,12)

    $raw = @(docker image inspect $image)

    if ($LASTEXITCODE -ne 0) {
        throw "QA_RUNTIME_IMAGE_UNAVAILABLE"
    }

    $metadata = @(($raw -join "`n") | ConvertFrom-Json)[0]

    if (
        $metadata.Config.Labels.'org.lotuslearn.qa.dockerfile-sha256' `
            -ne $dockerfileHash
    ) {
        throw "RUNTIME_DOCKERFILE_LABEL_MISMATCH"
    }

    $imageId = $metadata.Id

    if ($imageId -notmatch '^sha256:[a-f0-9]{64}$') {
        throw "INVALID_RUNTIME_IMAGE_ID"
    }

    $gates.runtimeIdentity = "PASS"
    Write-Host "RUNTIME_IDENTITY=PASS"

    $phase = "snapshotExport"
    $gates.snapshotExport = "FAIL"

    New-Item -ItemType Directory -Path $stage |
        Out-Null

    $stageCreated = $true

    $newDir = Join-Path $stage "new"

    New-Item -ItemType Directory -Path $newDir |
        Out-Null

    $bundle = Join-Path $stage "repo.bundle"
    $patch = Join-Path $stage "changes.patch"

    Invoke-QaGit @(
        "bundle", "create", $bundle,
        "refs/heads/$($before.Branch)"
    ) | Out-Null

    [IO.File]::WriteAllBytes($patch, [byte[]]@())

    Invoke-QaGit @(
        "-c", "core.safecrlf=false",
        "diff", "HEAD",
        "--binary", "--full-index",
        "--no-ext-diff", "--no-textconv",
        "--no-renames",
        "--output=$patch", "--"
    ) | Out-Null

    foreach ($path in $before.NewFiles) {

        $source = Join-Path $root $path
        $destination = Join-Path $newDir $path

        [IO.Directory]::CreateDirectory(
            [IO.Path]::GetDirectoryName($destination)
        ) | Out-Null

        [IO.File]::Copy($source, $destination, $false)
    }

    Write-QaLines `
        -Path (Join-Path $stage "expected.status") `
        -Lines $before.Status

    Write-QaLines `
        -Path (Join-Path $stage "expected.blobs") `
        -Lines $before.Blobs

    Copy-Item `
        -LiteralPath "scripts/qa/prepare-snapshot.sh" `
        -Destination (Join-Path $stage "prepare-snapshot.sh")

    $gates.snapshotExport = "PASS"
    Write-Host "SNAPSHOT_EXPORT=PASS"

    $phase = "execution"
    $gates.execution = "FAIL"

    $mount = "type=bind,source=$stage,target=/input,readonly"

    $dockerAttempted = $true

    if ($Mode -eq "Full") {

        . (Join-Path $PSScriptRoot "full-mode.ps1")

        Invoke-QaFull `
            -Session $session `
            -Label $label `
            -Stage $stage `
            -ImageId $imageId `
            -InputMount $mount `
            -SourceHead $before.Head `
            -SourceBranch $before.Branch `
            -ExpectedTests $ExpectedTests `
            -EvidenceDir $evidenceDir

    } else {

        docker run --rm `
            --name $session `
            --label $label `
            --pull=never `
            --network none `
            --mount $mount `
            -e "QA_HEAD=$($before.Head)" `
            -e "QA_BRANCH=$($before.Branch)" `
            --entrypoint /bin/bash `
            $imageId `
            /input/prepare-snapshot.sh

        if ($LASTEXITCODE -ne 0) {
            throw "SNAPSHOT_CONTAINER_FAILED"
        }
    }

    $gates.execution = "PASS"

}
catch {
    $failure = $_
    $failedPhase = $phase
}
finally {

    try {
        if ($dockerAttempted) {
            $gates.containerCleanup = "FAIL"

            $remaining = @(
                docker ps -a `
                    --filter "label=$label" `
                    --format '{{.ID}}'
            )

            if ($LASTEXITCODE -ne 0) {
                throw "CONTAINER_INVENTORY_FAILED"
            }

            foreach ($id in $remaining) {

                if ($id -notmatch '^[a-f0-9]{12,64}$') {
                    throw "INVALID_OWNED_CONTAINER_ID"
                }

                docker rm -f -v $id | Out-Null

                if ($LASTEXITCODE -ne 0) {
                    throw "OWNED_CONTAINER_CLEANUP_FAILED"
                }
            }

            $remaining = @(
                docker ps -a `
                    --filter "label=$label" `
                    --format '{{.ID}}'
            )

            if ($LASTEXITCODE -ne 0 -or $remaining.Count -ne 0) {
                throw "CONTAINER_CLEANUP_NOT_VERIFIED"
            }

            $gates.containerCleanup = "PASS"
            Write-Host "CONTAINER_CLEANUP=PASS"
        }

    } catch {
        $cleanupFailure = $_
    }

    if ($Mode -eq "Full" -and $dockerAttempted) {

        try {
            $gates.workspaceCleanup = "FAIL"
            Remove-QaFullVolume -Session $session
            $gates.workspaceCleanup = "PASS"
        } catch {
            $cleanupFailure = $_
        }
    }

    try {
        if ($stageCreated) {
            $gates.snapshotCleanup = "FAIL"

            Remove-Item `
                -LiteralPath $stage `
                -Recurse -Force

            if (Test-Path -LiteralPath $stage) {
                throw "SNAPSHOT_CLEANUP_NOT_VERIFIED"
            }

            $gates.snapshotCleanup = "PASS"
            Write-Host "TEMPORARY_SNAPSHOT_CLEANUP=PASS"
        }

    } catch {
        $cleanupFailure = $_
    }

    if ($null -ne $before) {

        $gates.sourceIntegrity = "FAIL"

        try {
            $after = Get-QaState

            if (
                $before.Head -ne $after.Head -or
                $before.Branch -ne $after.Branch -or
                (($before.Status | Sort-Object) -join "`n") -cne
                (($after.Status | Sort-Object) -join "`n") -or
                (($before.Hashes | Sort-Object) -join "`n") -cne
                (($after.Hashes | Sort-Object) -join "`n")
            ) {
                throw "ORIGINAL_SOURCE_CHANGED"
            }

            $gates.sourceIntegrity = "PASS"
            Write-Host "ORIGINAL_SOURCE_INTEGRITY=PASS"
        }
        catch {
            $integrityFailure = $_
            Write-Host "ORIGINAL_SOURCE_INTEGRITY=FAIL"
        }
    }

    Pop-Location
}

$verdict = "PASS"

$requiredGates = @(
    "sourcePreflight"
    "runtimeIdentity"
    "snapshotExport"
    "execution"
    "sourceIntegrity"
    "containerCleanup"
    "snapshotCleanup"
)

if ($Mode -eq "Full") {
    $requiredGates += "workspaceCleanup"
}

foreach ($gate in $requiredGates) {
    if ($gates[$gate] -ne "PASS") {
        $verdict = "FAIL"
    }
}

if ($failure -or $cleanupFailure -or $integrityFailure) {
    $verdict = "FAIL"
}

$report = [ordered]@{
    schemaVersion = 1
    sessionId = $session
    mode = $Mode
    verdict = $verdict
    startedAtUtc = $started
    expectedTests = $ExpectedTests
    runtimeImageId = $imageId

    gates = $gates

    source = [ordered]@{
        before = $before
        after = $after
    }

    failure = [ordered]@{
        executionFailed = ($null -ne $failure)
        failedPhase = $failedPhase
        cleanupFailed = ($null -ne $cleanupFailure)
        integrityFailed = ($null -ne $integrityFailure)
    }
}

Write-QaReport -Report $report -Directory $evidenceDir

if ($cleanupFailure) {
    throw "QA_CLEANUP_FAILED: $cleanupFailure"
}

if ($failure) {
    throw $failure
}

if ($integrityFailure) {
    throw "QA_SOURCE_INTEGRITY_FAILED"
}

if ($report.verdict -ne "PASS") {
    throw "QA_REPORT_VERDICT_FAILED"
}

if ($Mode -eq "Full") {
    Write-Host "QA_FULL_MODE=PASS" -ForegroundColor Green
} else {
    Write-Host "QA_SNAPSHOT_MODE=PASS" -ForegroundColor Green
}
