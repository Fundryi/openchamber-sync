# Scratch settings-sync run

From the repo root, use PowerShell 7.4 or newer on Windows, Ubuntu in WSL, the installed dependencies in `node_modules`, Linux Node under `spike/linux-node/`, and Playwright Chromium. Build the service and panel with `npm run build` before running the suite.

```powershell
pwsh -NoProfile -File tools/scratch/guard.ps1 baseline
node test/e2e/run.mjs
```

The idle baseline takes three minutes. It checks for the absence of scratch processes and records the live roots before the run. The runner checks the guard before startup, after each step, and after shutdown. A guard failure stops the run immediately and triggers cleanup. `settings.json` changes are compared by key and only the four live-window keys are tolerated; `preferences.json` changes always fail the guard. See `tools/scratch/guard.ps1` for the live roots and the Phase 0 churn allowlist.

| Harness name | Control view role | Runtime | Local listen port |
| --- | --- | --- | --- |
| `h` | `l`, Linux target | Ubuntu on WSL | 47201 |
| `p` | `c`, control and parent | Windows | 47202 |
| `q` | `a`, Windows target | Windows | 47203 |

The runner writes the fake desktop connection list to `p`'s scratch `openchamber-data/settings.json` while `p` is stopped. The desktop fixture and pinned device links advertise runner-owned loopback proxies for all extension traffic. The request audit counts methods and paths through these proxies and rejects `GET` or `PUT /api/config/settings`; the browsers and runner connect directly for settings edits and verification. A separate loopback origin for the same Windows server verifies that a device link upgrades by server identity. Windows reaches WSL via local WSL forwarding.

Each run has a fresh `spike/scratch-e2e/run-*/` directory for Windows profiles, the browser profile, per-instance passwords, PID files and server logs. The Linux instance gets an owner-only temporary directory on the WSL filesystem, recorded in `h/linux-root`. The runner removes that temporary directory after the final stop and keeps its server log under `spike/scratch-e2e/`. All three canaries run as `serve` with isolated home, config, data, cache and temp locations. The desktop settings check drives the hosted settings UI, routing only its settings requests to the `desktop` preferences slot. The phone check opens the control panel in a fresh touch context at `/?surface=mobile`.

Per-step results, guard output, the proxy audit, and browser evidence are written to `spike/evidence/cv-e2e-v3/run-*/`. Check 4 requires an already-open target window to display the new value within 15 seconds without reload. The other successful applies also watch an already-open window re-fetch the applied settings in the same document.

Linux runs the staged canary on the WSL filesystem. `start-linux.ps1 -StageRuntime` archives the repo's `node_modules`, and `linux.sh` extracts it and stages Linux Node in the owner-only temporary directory. Step 1 installs the extension by hand only on `p`, then installs `q` and `h` through `p`'s panel. To exercise Update, the runner substitutes an older version in `h`'s installed scratch manifest while `h` is stopped. The staged service entry mirrors its output to a scratch data-dir log for the privacy check; the inlined recorder travels with the package installed by the panel. The built extension in the repo is not changed.

The guard tolerates, besides the idle-baseline churn: the live app's own files in `~/.config/openchamber` (including its `message-search.sqlite` index with `-wal` and `-shm`), the desktop app's cache folders, and the `log/`, `shell/`, and `snapshot/` folders under `~/.local/share/opencode` that coding agents write to.

Start and stop manual instances with these commands when no suite is running:

```powershell
pwsh -NoProfile -File tools/scratch/start-linux.ps1
pwsh -NoProfile -File tools/scratch/start.ps1 -Name p
pwsh -NoProfile -File tools/scratch/start.ps1 -Name q
pwsh -NoProfile -File tools/scratch/stop.ps1 -Name q
pwsh -NoProfile -File tools/scratch/stop.ps1 -Name p
pwsh -NoProfile -File tools/scratch/stop.ps1 -Name h -Cleanup
```

If a runner was terminated before cleanup, set `SYNC_SCRATCH_RUN` to its `run-*` directory name before issuing the stop commands. Each stop kills the instance's process tree and every process whose command line (Windows and WSL) or environment or working directory (WSL) names the instance's folder, then fails unless none of them runs and nothing listens on the instance's port. `node test/e2e/stop-probe.mjs` checks this against fake instances on a free port (`SYNC_SCRATCH_PROBE_PORT` overrides the port for that probe only). Use `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to select an existing Playwright Chromium install when it is outside the default cache.
