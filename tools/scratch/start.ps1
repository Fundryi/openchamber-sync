param([Parameter(Mandatory)][ValidateSet('p', 'q')][string]$Name)
. (Join-Path $PSScriptRoot 'common.ps1')

$port = Get-ScratchPort $Name
$dir = Initialize-Instance $Name
$homeDir = Join-Path $dir 'home'
$drive = [IO.Path]::GetPathRoot($homeDir).TrimEnd('\')
$isolated = @{
    HOME = $homeDir
    USERPROFILE = $homeDir
    HOMEDRIVE = $drive
    HOMEPATH = $homeDir.Substring($drive.Length)
    APPDATA = Join-Path $homeDir 'AppData/Roaming'
    LOCALAPPDATA = Join-Path $homeDir 'AppData/Local'
    XDG_CONFIG_HOME = Join-Path $homeDir '.config'
    XDG_DATA_HOME = Join-Path $homeDir '.local/share'
    XDG_STATE_HOME = Join-Path $homeDir '.local/state'
    XDG_CACHE_HOME = Join-Path $homeDir '.cache'
    TEMP = Join-Path $dir 'tmp'
    TMP = Join-Path $dir 'tmp'
    OPENCHAMBER_DATA_DIR = Join-Path $dir 'openchamber-data'
}
foreach ($key in $isolated.Keys | Where-Object { $_ -notin 'HOMEDRIVE', 'HOMEPATH' }) {
    New-Item -Type Directory -Force $isolated[$key] | Out-Null
}
$required = 'SystemRoot', 'WINDIR', 'SystemDrive', 'ComSpec', 'PATH', 'PATHEXT', 'OS',
    'PROCESSOR_ARCHITECTURE', 'PROCESSOR_ARCHITEW6432', 'NUMBER_OF_PROCESSORS'
foreach ($key in (Get-ChildItem Env:).Name) {
    if ($key -notin $required -and -not $isolated.ContainsKey($key)) {
        $isolated[$key] = $null
    }
}
$isolated.OPENCHAMBER_UI_PASSWORD = Get-ScratchPassword $Name
$isolated.NO_COLOR = '1'
$node = (Get-Command node -CommandType Application).Source | Select-Object -First 1
$args = "`"$Cli`" serve --foreground --host 127.0.0.1 --port $port"
$child = Start-Process $node -ArgumentList $args -Environment $isolated -WorkingDirectory $dir -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $dir 'serve.log') -RedirectStandardError (Join-Path $dir 'serve.stderr.log') -PassThru
Set-Content -LiteralPath (Join-Path $dir 'pid') -Value $child.Id
try {
    Wait-Scratch $port
} catch {
    & (Join-Path $PSScriptRoot 'stop.ps1') -Name $Name
    throw
}
Write-Output "Scratch $Name ready on $port."
