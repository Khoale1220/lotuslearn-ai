function Invoke-QaDockerLogged {
    param(
        [string[]]$Arguments,
        [string]$Secret,
        [string]$LogPath
    )

    $ErrorActionPreference = "Continue"
    $PSNativeCommandUseErrorActionPreference = $false

    & docker @Arguments 2>&1 | ForEach-Object {

        $line = "$_"

        if ($Secret) {
            $line = $line.Replace($Secret, "[REDACTED]")
        }

        $line = $line -replace `
            '(?i)postgres(?:ql)?://\S+', `
            '[DB_URL_REDACTED]'

        Write-Host $line

        Add-Content -LiteralPath $LogPath `
            -Value $line -Encoding UTF8 -ErrorAction Stop
    }

    $exitCode = $LASTEXITCODE

    if ($exitCode -ne 0) {
        throw "DOCKER_COMMAND_FAILED: $($Arguments[0]) EXIT=$exitCode"
    }
}

function Get-QaVolumeNames {

    $names = @(docker volume ls --format '{{.Name}}')

    if ($LASTEXITCODE -ne 0) {
        throw "VOLUME_INVENTORY_FAILED"
    }

    $names
}

function Assert-QaVolumeOwnership {
    param([string]$Name, [string]$Session)

    $raw = @(docker volume inspect $Name)

    if ($LASTEXITCODE -ne 0) {
        throw "VOLUME_INSPECT_FAILED"
    }

    $info = @(($raw -join "`n") | ConvertFrom-Json)[0]

    if (
        $info.Name -ne $Name -or
        $info.Labels.'org.lotuslearn.qa.session' -ne $Session
    ) {
        throw "VOLUME_OWNERSHIP_MISMATCH"
    }
}

function Remove-QaFullVolume {
    param([string]$Session)

    $name = "$Session-workspace"

    if (@(Get-QaVolumeNames) -contains $name) {

        Assert-QaVolumeOwnership `
            -Name $name -Session $Session

        docker volume rm $name | Out-Null

        if ($LASTEXITCODE -ne 0) {
            throw "OWNED_WORKSPACE_CLEANUP_FAILED"
        }
    }

    if (@(Get-QaVolumeNames) -contains $name) {
        throw "WORKSPACE_CLEANUP_NOT_VERIFIED"
    }

    Write-Host "WORKSPACE_CLEANUP=PASS"
}

function Invoke-QaFull {
    param(
        [string]$Session,
        [string]$Label,
        [string]$Stage,
        [string]$ImageId,
        [string]$InputMount,
        [string]$SourceHead,
        [string]$SourceBranch,
        [int]$ExpectedTests,
        [string]$EvidenceDir
    )

    $ErrorActionPreference = "Continue"
    $PSNativeCommandUseErrorActionPreference = $false

    $password = [guid]::NewGuid().ToString("N")
    $volume = "$Session-workspace"
    $log = Join-Path $EvidenceDir "full.log"

    New-Item -ItemType File -Path $log `
        -ErrorAction Stop | Out-Null

    Write-Host "FULL_LOG=$log"

    Copy-Item `
        -LiteralPath "scripts/qa/full-container.sh" `
        -Destination (Join-Path $Stage "full-container.sh") `
        -ErrorAction Stop

    $pgImage = docker image inspect postgres:18 `
        --format '{{.Id}}'

    if (
        $LASTEXITCODE -ne 0 -or
        "$pgImage" -notmatch '^sha256:[a-f0-9]{64}$'
    ) {
        throw "POSTGRES_18_IMAGE_UNAVAILABLE"
    }

    if (@(Get-QaVolumeNames) -contains $volume) {
        throw "WORKSPACE_VOLUME_ALREADY_EXISTS"
    }

    Invoke-QaDockerLogged `
        -Arguments @(
            "volume", "create",
            "--label", $Label,
            $volume
        ) `
        -Secret $password -LogPath $log

    Assert-QaVolumeOwnership `
        -Name $volume -Session $Session

    $workspaceMount = "type=volume,source=$volume,target=/qa"

    $common = @(
        "run", "--rm", "--pull=never",
        "--label", $Label,
        "--mount", $InputMount,
        "--mount", $workspaceMount,
        "-e", "QA_HEAD=$SourceHead",
        "-e", "QA_BRANCH=$SourceBranch"
    )

    Write-Host "`n=== FULL QA BOOTSTRAP ==="

    Invoke-QaDockerLogged `
        -Arguments (
            $common + @(
                "--name", "$Session-setup",
                "--network", "bridge",
                "--entrypoint", "/bin/bash",
                $ImageId,
                "/input/full-container.sh",
                "setup"
            )
        ) `
        -Secret $password -LogPath $log

    Write-Host "`n=== CREATE ISOLATED DATABASE ==="

    $created = @(
        docker create --pull=never `
            --name "$Session-postgres" `
            --label $Label `
            --network none `
            -e "POSTGRES_USER=postgres" `
            -e "POSTGRES_PASSWORD=$password" `
            -e "POSTGRES_DB=lotuslearn_test" `
            $pgImage 2>&1
    )

    if (
        $LASTEXITCODE -ne 0 -or
        $created.Count -ne 1 -or
        "$($created[0])" -notmatch '^[a-f0-9]{64}$'
    ) {
        throw "ISOLATED_DATABASE_CREATION_FAILED"
    }

    $dbId = "$($created[0])"

    Invoke-QaDockerLogged `
        -Arguments @("start", $dbId) `
        -Secret $password -LogPath $log

    Write-Host "WINDOWS_HOST_PORTS_PUBLISHED=0"

    Write-Host "`n=== OFFLINE FULL QA ==="

    Invoke-QaDockerLogged `
        -Arguments (
            $common + @(
                "--name", "$Session-run",
                "--network", "container:$dbId",
                "--mount", "type=bind,source=$EvidenceDir,target=/evidence",
                "-e", "QA_PASSWORD=$password",
                "-e", "QA_EXPECTED_TESTS=$ExpectedTests",
                "--entrypoint", "/bin/bash",
                $ImageId,
                "/input/full-container.sh",
                "run"
            )
        ) `
        -Secret $password -LogPath $log

    $evidence = Get-Content -LiteralPath $log -Raw

    if ($evidence -notmatch '(?m)^FULL_CONTAINER_CERTIFICATION=PASS\s*$') {
        throw "FULL_CERTIFICATION_MARKER_MISSING"
    }

    Write-Host "FULL_ENGINE_EXECUTION=PASS"
}
