param([Parameter(Mandatory)][ValidateSet('h', 'p', 'q')][string]$Name, [switch]$Cleanup)
. (Join-Path $PSScriptRoot 'common.ps1')

$dir = [IO.Path]::GetFullPath((Join-Path $Scratch $Name))
$pidFile = Join-Path $dir 'pid'
$port = Get-ScratchPort $Name
$mentioned = @($dir, $dir.Replace('\', '/'))

function Get-Tree([int]$Id, [datetime]$Since) {
    $all = @(Get-CimInstance Win32_Process | Where-Object { $_.CreationDate -ge $Since })
    $tree = [Collections.Generic.List[object]]::new()
    $queue = [Collections.Generic.Queue[int]]::new()
    $queue.Enqueue($Id)
    while ($queue.Count) {
        $parent = $queue.Dequeue()
        foreach ($child in $all) {
            if ($child.ParentProcessId -ne $parent -or $child.ProcessId -eq $Id) { continue }
            if (@($tree | Where-Object { $_.ProcessId -eq $child.ProcessId }).Count) { continue }
            $tree.Add($child)
            $queue.Enqueue($child.ProcessId)
        }
    }
    $tree
}

function Test-Alive($Process) {
    $now = Get-CimInstance Win32_Process -Filter "ProcessId = $($Process.ProcessId)"
    [bool]($now -and $now.CreationDate -eq $Process.CreationDate)
}

function Get-Mentioning {
    $patterns = @($mentioned | ForEach-Object { [regex]::new([regex]::Escape($_) + '(?=$|["''\\/\s])', 'IgnoreCase') })
    @(Get-CimInstance Win32_Process | Where-Object {
        $line = $_.CommandLine
        $_.ProcessId -ne $PID -and $line -and @($patterns | Where-Object { $_.IsMatch($line) }).Count -gt 0
    })
}

function Stop-Remaining($Tree, [bool]$CheckPort) {
    $deadline = (Get-Date).AddSeconds(15)
    while ($true) {
        $alive = @(@($Tree | Where-Object { Test-Alive $_ }) + (Get-Mentioning) | Sort-Object ProcessId -Unique)
        $listeners = if ($CheckPort) { @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) } else { @() }
        if (-not $alive.Count -and -not $listeners.Count) { return }
        if ((Get-Date) -ge $deadline) {
            throw "Scratch $Name did not stop: processes [$(@($alive.ProcessId) -join ', ')] still run, $($listeners.Count) listener(s) on port $port."
        }
        foreach ($process in $alive) { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Milliseconds 500
    }
}

if ($Name -eq 'h') {
    $script = Get-WslPath (Join-Path $PSScriptRoot 'linux.sh')
    $linuxDir = Get-WslPath $dir
    $linuxCli = Get-WslPath $Cli
    $mentioned += $linuxDir
    wsl.exe -d Ubuntu -e bash $script stop $linuxDir $linuxCli $port
    if ($LASTEXITCODE -ne 0) { throw 'WSL scratch stop failed or left a process or listener behind.' }
    Stop-Remaining @() $false
    if ($Cleanup -and (Test-Path -LiteralPath $dir)) {
        wsl.exe -d Ubuntu -e bash $script cleanup $linuxDir $linuxCli
        if ($LASTEXITCODE -ne 0) { throw 'WSL scratch data cleanup failed.' }
        $archive = Join-Path $dir 'runtime.tar'
        if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive }
    }
} else {
    $tree = @()
    if (Test-Path -LiteralPath $pidFile) {
        $rootPid = [int](Get-Content -LiteralPath $pidFile -Raw)
        $since = (Get-Item -LiteralPath $pidFile).CreationTime.AddSeconds(-5)
        $root = Get-CimInstance Win32_Process -Filter "ProcessId = $rootPid" | Where-Object { $_.CreationDate -ge $since }
        if ($root -and ($root.CommandLine -notlike "*$Cli*" -or $root.CommandLine -notlike "*--port $port*")) {
            throw "PID $rootPid does not belong to scratch $Name."
        }
        $tree = @(@($root) + @(Get-Tree $rootPid $since) | Where-Object { $_ })
        if ($root) { & "$env:SystemRoot/System32/taskkill.exe" /pid $rootPid /t /f | Out-Null }
    }
    Stop-Remaining $tree $true
}
if (Test-Path -LiteralPath $pidFile) { Remove-Item -LiteralPath $pidFile }
Write-Output "Scratch $Name stopped and checked."
