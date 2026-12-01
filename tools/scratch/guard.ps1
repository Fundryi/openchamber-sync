param(
    [Parameter(Mandatory, Position = 0)][ValidateSet('baseline', 'snapshot', 'check')][string]$Mode,
    [int]$IdleSeconds = 180
)
. (Join-Path $PSScriptRoot 'common.ps1')

$profileRoot = Join-Path $env:USERPROFILE 'AppData/Roaming/OpenChamber'
$chamber = Join-Path $env:USERPROFILE '.config/openchamber'
$settings = Join-Path $chamber 'settings.json'
$opencodeData = Join-Path $env:USERPROFILE '.local/share/opencode'
$agentChurn = @((Join-Path $opencodeData 'log'), (Join-Path $opencodeData 'shell'), (Join-Path $opencodeData 'snapshot')) | ForEach-Object { [IO.Path]::GetFullPath($_) }
$roots = @(
    $chamber
    (Join-Path $env:USERPROFILE '.config/opencode')
    $opencodeData
    $profileRoot
    (Join-Path $env:APPDATA 'OpenChamber')
) | Sort-Object -Unique
$baselineFile = Join-Path $ScratchBase 'guard.json'
$churnFile = Join-Path $ScratchBase 'guard-churn.json'
$volatile = [Collections.Generic.HashSet[string]]::new([string[]]@('activeProjectId', 'lastDirectory', 'desktopWindowState', 'projects'), [StringComparer]::Ordinal)
$liveApp = @('apns-tokens.json', 'push-open-tags.json', 'push-subscriptions.json', 'memory.json', 'memory-dream.json',
    'sessions-directories.json', 'sessions-unread.json', 'sessions-archive.json', 'session-drafts.json', 'session-warming.json',
    'message-queue.json', 'dispatch-results.json', 'tracked-items.json', 'render-later-pages.json', 'discovered-apps.json',
    'skills-catalog-cache.json', 'skills-github-meta.json', 'relay-host.lock',
    'message-search.sqlite', 'message-search.sqlite-wal', 'message-search.sqlite-shm')

function Get-FileState {
    $files = @{}
    $options = [IO.EnumerationOptions]::new()
    $options.RecurseSubdirectories = $true
    $options.IgnoreInaccessible = $true
    $options.AttributesToSkip = [IO.FileAttributes]::ReparsePoint
    foreach ($root in $roots) {
        if (-not (Test-Path -LiteralPath $root)) { continue }
        foreach ($file in [IO.DirectoryInfo]::new($root).EnumerateFiles('*', $options)) {
            $critical = $file.Name -in 'preferences.json', 'settings.json'
            $hash = if ($critical) { (Get-FileHash -LiteralPath $file.FullName).Hash }
            $files[$file.FullName] = "$($file.Length)|$($file.LastWriteTimeUtc.Ticks)|$hash"
        }
    }
    $files
}

function Get-SettingsKeys {
    if (-not (Test-Path -LiteralPath $settings)) { return @{} }
    $script = "const c=require('node:crypto'),j=JSON.parse(require('node:fs').readFileSync(process.argv[1],'utf8'));if(!j||typeof j!=='object'||Array.isArray(j))process.exit(1);console.log(JSON.stringify(Object.fromEntries(Object.entries(j).map(([k,v])=>[k,c.createHash('sha256').update(JSON.stringify(v)).digest('hex')]))))"
    $hashes = node -e $script $settings
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read live settings key hashes.' }
    $hashes | ConvertFrom-Json -AsHashtable
}

function Get-ChangedKeys($old, $new) {
    @($old.Keys) + @($new.Keys) | Sort-Object -Unique | Where-Object { $old[$_] -ne $new[$_] }
}

function Get-ChangedSettingsKeys($old, $new) {
    $names = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($key in @($old.Keys) + @($new.Keys)) { [void]$names.Add($key) }
    $sorted = [string[]]@($names)
    [Array]::Sort($sorted, [StringComparer]::Ordinal)
    foreach ($key in $sorted) { if (-not [string]::Equals([string]$old[$key], [string]$new[$key], [StringComparison]::Ordinal)) { $key } }
}

function Get-UnexpectedSettingsKeys($keys) {
    @($keys | Where-Object { -not $volatile.Contains($_) })
}

function Get-ChurnKey([string]$Path) { $Path -replace '-(wal|shm|journal)$', '' }

function Read-GuardFile([string]$File) {
    if (Test-Path -LiteralPath $File) { Get-Content -LiteralPath $File -Raw | ConvertFrom-Json -AsHashtable }
    else { @{} }
}

New-Item -ItemType Directory -Force $ScratchBase | Out-Null
if ($Mode -eq 'baseline') {
    if (Get-ChildItem -LiteralPath $ScratchBase -Filter 'pid' -File -Recurse -ErrorAction SilentlyContinue) {
        throw 'Stop scratch instances before baselining.'
    }
    $start = Get-FileState
    Start-Sleep -Seconds $IdleSeconds
    $files = Get-FileState
    $churn = Read-GuardFile $churnFile
    foreach ($path in (Get-ChangedKeys $start $files)) {
        if ([IO.Path]::GetFileName($path) -in 'settings.json', 'preferences.json') { continue }
        if ($start.ContainsKey($path) -and $files.ContainsKey($path)) { $churn["file:$(Get-ChurnKey $path)"] = $true }
        else { $churn["dir:$([IO.Path]::GetDirectoryName($path))"] = $true }
    }
    $churn | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $churnFile
    Write-Output "Idle baseline classified $($churn.Count) churn entries."
}
if ($Mode -in 'baseline', 'snapshot') {
    if ($Mode -eq 'snapshot') { $files = Get-FileState }
    @{ files = $files; settings = Get-SettingsKeys } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $baselineFile
    Write-Output "Guard snapshot: $($files.Count) files."
    return
}

$baseline = Read-GuardFile $baselineFile
if (-not $baseline.ContainsKey('files')) { throw 'Create an idle guard baseline before running smoke tests.' }
$current = Get-FileState
$churn = Read-GuardFile $churnFile
$noise = 0
$leaks = @(
    foreach ($path in (Get-ChangedKeys $baseline.files $current)) {
        $file = [IO.Path]::GetFileName($path)
        $directory = [IO.Path]::GetDirectoryName($path)
        $known = $false
        if ($path -eq $settings -and $baseline.files.ContainsKey($path) -and $current.ContainsKey($path)) {
            $keys = @(Get-ChangedSettingsKeys $baseline.settings (Get-SettingsKeys))
            Write-Host "Live settings changed keys: $($keys -join ', ')"
            $known = (Get-UnexpectedSettingsKeys $keys).Count -eq 0
        } elseif ($file -notin 'settings.json', 'preferences.json') {
            $insideDesktopCache = $path.StartsWith("$profileRoot\", [StringComparison]::OrdinalIgnoreCase) -and $directory -ne $profileRoot
            $insideAgentChurn = @($agentChurn | Where-Object { $path.StartsWith("$_\", [StringComparison]::OrdinalIgnoreCase) }).Count -gt 0
            $known = ($directory -eq $chamber -and $file -in $liveApp) -or $insideDesktopCache -or $insideAgentChurn -or
                $churn.ContainsKey("file:$(Get-ChurnKey $path)") -or $churn.ContainsKey("dir:$directory")
        }
        if ($known) { $noise++ } else { $path }
    }
)
if ($leaks.Count) {
    Write-Output "CHANGES OUTSIDE CHURN: $($leaks.Count)"
    $leaks
    exit 1
}
Write-Output "Guard clean: $($baseline.files.Count) baseline files; $noise live-app churn changes."
