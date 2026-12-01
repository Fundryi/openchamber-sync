import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';

const GUARD = path.join(import.meta.dirname, '..', 'tools', 'scratch', 'guard.ps1');
const pwsh = spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0'], { stdio: 'ignore', windowsHide: true }).status === 0;

const PROBE = `
$ast = [Management.Automation.Language.Parser]::ParseFile($env:GUARD_FILE, [ref]$null, [ref]$null)
$parts = $ast.FindAll({ param($n)
    ($n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -in 'Get-ChangedSettingsKeys', 'Get-UnexpectedSettingsKeys') -or
    ($n -is [Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -eq '$volatile')
}, $true)
foreach ($part in $parts) { . ([scriptblock]::Create($part.Extent.Text)) }
$shy = 'projec' + [char]0xAD + 'ts'
$base = ('{"settings":{"FontSize":"a","fontSize":"b","Projects":"x","projects":"p"}}' | ConvertFrom-Json -AsHashtable).settings
$now = ('{"FontSize":"a","fontSize":"c","Projects":"y","projects":"q","SHY":"z"}'.Replace('SHY', $shy)) | ConvertFrom-Json -AsHashtable
$changed = @(Get-ChangedSettingsKeys $base $now)
($changed | ForEach-Object { $_.Replace($shy, 'projec-shy-ts') }) -join ','
((Get-UnexpectedSettingsKeys $changed) | ForEach-Object { $_.Replace($shy, 'projec-shy-ts') }) -join ','
`;

test('the live settings guard compares keys and the volatile allowlist ordinally', { skip: !pwsh && 'pwsh is not installed' }, () => {
  const out = execFileSync('pwsh', ['-NoProfile', '-Command', PROBE], { encoding: 'utf8', windowsHide: true, env: { ...process.env, GUARD_FILE: GUARD } }).trim().split(/\r?\n/);
  assert.deepEqual(out, ['Projects,fontSize,projects,projec-shy-ts', 'Projects,fontSize,projec-shy-ts']);
});
