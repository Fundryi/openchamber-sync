$ErrorActionPreference = 'Stop'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$ScratchBase = Join-Path $Repo 'spike/scratch-e2e'
$runName = $env:SYNC_SCRATCH_RUN
if ($runName -and $runName -notmatch '^run-[a-f0-9]{8}$') { throw 'Invalid scratch run name.' }
$Scratch = if ($runName) { Join-Path $ScratchBase $runName } else { $ScratchBase }
$Cli = Join-Path $Repo 'node_modules/@openchamber/web/build/bin/cli.js'

function Get-ScratchPort([string]$Name) {
    if ($env:SYNC_SCRATCH_PROBE_PORT) { return [int]$env:SYNC_SCRATCH_PROBE_PORT }
    @{ h = 47201; p = 47202; q = 47203 }[$Name]
}

function Initialize-Instance([string]$Name) {
    if (-not (Test-Path -LiteralPath $Cli)) { throw 'Install the repo dependencies first.' }
    $dir = Join-Path $Scratch $Name
    New-Item -Type Directory -Force $dir | Out-Null
    if (Test-Path -LiteralPath (Join-Path $dir 'pid')) { throw "Stop $Name before starting it again." }
    $port = Get-ScratchPort $Name
    $listeners = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
    foreach ($listener in $listeners) {
        $process = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
        if ($Name -ne 'h' -or $process.ProcessName -ne 'wslrelay') { throw "Port $port is already in use." }
    }
    $dir
}

function Get-ScratchPassword([string]$Name) {
    $file = Join-Path (Join-Path $Scratch $Name) 'password.txt'
    if (-not (Test-Path -LiteralPath $file)) {
        $value = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
        Set-Content -LiteralPath $file -Value $value -NoNewline -Encoding ascii
    }
    (Get-Content -LiteralPath $file -Raw).Trim()
}

function Get-WslPath([string]$Path) {
    $result = wsl.exe -d Ubuntu -e wslpath -a -u $Path
    if ($LASTEXITCODE -ne 0) { throw 'WSL could not resolve a harness path.' }
    $result.Trim()
}

function Wait-Scratch([int]$Port) {
    $deadline = (Get-Date).AddSeconds(90)
    while ((Get-Date) -lt $deadline) {
        try {
            $r = Invoke-WebRequest "http://127.0.0.1:$Port/health" -TimeoutSec 2 -SkipHttpErrorCheck -NoProxy
            if ($r.StatusCode -eq 200) { return }
        } catch {}
        Start-Sleep -Milliseconds 500
    }
    throw "Scratch health timed out on port $Port. See serve.log."
}
