param([switch]$StageRuntime)
. (Join-Path $PSScriptRoot 'common.ps1')

$port = Get-ScratchPort h
$dir = Initialize-Instance h
$listeners = wsl.exe -d Ubuntu -e ss -H -ltn "sport = :$port"
if ($LASTEXITCODE -ne 0) { throw 'Cannot check the WSL scratch port.' }
if ($listeners) { throw "WSL port $port is already in use." }
$linuxDir = Get-WslPath $dir
$linuxCli = Get-WslPath $Cli
$linuxNode = Get-ChildItem (Join-Path $Repo 'spike/linux-node') -Directory |
    ForEach-Object { Join-Path $_.FullName 'bin/node' } |
    Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $linuxNode) { throw 'Place the Phase 0 Linux Node distribution in spike/linux-node.' }
$linuxNode = Get-WslPath $linuxNode
Get-ScratchPassword h | Out-Null
$password = Get-WslPath (Join-Path $dir 'password.txt')
$script = Get-WslPath (Join-Path $PSScriptRoot 'linux.sh')
$args = "-d Ubuntu -e bash `"$script`" start `"$linuxDir`" `"$linuxCli`" `"$linuxNode`" `"$password`" $port"
if ($StageRuntime) {
    $archive = Join-Path $dir 'runtime.tar'
    if (-not (Test-Path -LiteralPath $archive)) {
        $tempArchive = "$archive.tmp"
        & "$env:SystemRoot/System32/tar.exe" -cf $tempArchive -C $Repo node_modules
        if ($LASTEXITCODE -ne 0) { throw 'Could not archive the installed canary runtime.' }
        Move-Item -LiteralPath $tempArchive -Destination $archive
    }
    $args += " `"$(Get-WslPath $archive)`""
}
$child = Start-Process wsl.exe -ArgumentList $args -WindowStyle Hidden -PassThru
Set-Content -LiteralPath (Join-Path $dir 'pid') -Value $child.Id
try {
    Wait-Scratch $port
} catch {
    & (Join-Path $PSScriptRoot 'stop.ps1') -Name h
    throw
}
Write-Output "Scratch h ready on $port."
