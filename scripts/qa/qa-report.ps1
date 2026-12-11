function Get-QaLogMetadata {
    param([string]$Path)

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        return $null
    }

    $item = Get-Item -LiteralPath $Path

    [ordered]@{
        path = $item.FullName
        bytes = $item.Length
        sha256 = (
            Get-FileHash -LiteralPath $Path -Algorithm SHA256
        ).Hash.ToLowerInvariant()
    }
}

function Write-QaReport {
    param(
        $Report,
        [string]$Directory
    )

    $fullPath = Join-Path $Directory "full.log"
    $regressionPath = Join-Path $Directory "regression.log"

    $fullLog = Get-QaLogMetadata $fullPath
    $regressionLog = Get-QaLogMetadata $regressionPath

    $fullText = ""
    $regressionText = ""

    if ($null -ne $fullLog) {
        $fullText = [string](
            Get-Content -LiteralPath $fullPath -Raw
        )
    }

    if ($null -ne $regressionLog) {
        $regressionText = [string](
            Get-Content -LiteralPath $regressionPath -Raw
        )
    }

    $required = @(
        "DEPENDENCY_BOOTSTRAP=PASS"
        "ISOLATED_POSTGRES_18=PASS"
        "LINT=PASS"
        "MIGRATION_IDEMPOTENCY=PASS"
        "CANONICAL_MIGRATIONS=PASS"
        "FULL_NODE_REGRESSION=PASS"
        "PRODUCTION_BUILD=PASS"
        "ZERO_TYPESCRIPT_REPOSITORY=PASS"
        "FULL_CONTAINER_CERTIFICATION=PASS"
    )

    $observed = @(
        foreach ($marker in $required) {
            if ($fullText -match (
                '(?m)^' + [regex]::Escape($marker) + '\r?$'
            )) {
                $marker
            }
        }
    )

    $counts = [regex]::Matches(
        $regressionText,
        '(?m)^NODE_TESTS_PASSED=(\d+)/(\d+)\r?$'
    )

    $passed = $null
    $total = $null

    if ($counts.Count -gt 0) {
        $last = $counts[$counts.Count - 1]
        $passed = [int]$last.Groups[1].Value
        $total = [int]$last.Groups[2].Value
    }

    $Report["evidence"] = [ordered]@{
        fullLog = $fullLog
        regressionLog = $regressionLog
        observedMarkers = $observed
        testsPassed = $passed
        testsTotal = $total
    }

    $Report["fullEvidenceValidation"] = "NOT_RUN"

    if (
        $Report.mode -eq "Full" -and
        $Report.verdict -eq "PASS"
    ) {
        if (
            $null -eq $fullLog -or
            $null -eq $regressionLog -or
            $observed.Count -ne $required.Count -or
            $null -eq $total -or
            $total -le 0 -or
            $passed -ne $total -or
            (
                $Report.expectedTests -gt 0 -and
                $total -ne $Report.expectedTests
            )
        ) {
            $Report["fullEvidenceValidation"] = "FAIL"
            $Report["verdict"] = "FAIL"
        }
        else {
            $Report["fullEvidenceValidation"] = "PASS"
        }
    }

    $Report["finishedAtUtc"] = (
        [DateTime]::UtcNow.ToString("o")
    )

    $path = Join-Path $Directory "report.json"
    $temporary = Join-Path $Directory "report.json.tmp"

    if (Test-Path -LiteralPath $path) {
        throw "REPORT_ALREADY_EXISTS"
    }

    $json = $Report | ConvertTo-Json -Depth 12

    [IO.File]::WriteAllText(
        $temporary,
        $json,
        [Text.UTF8Encoding]::new($false)
    )

    [IO.File]::Move($temporary, $path)

    Write-Host "QA_REPORT=$path"
    Write-Host "QA_REPORT_VERDICT=$($Report.verdict)"
}
