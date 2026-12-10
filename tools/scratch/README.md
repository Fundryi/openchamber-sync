# Scratch instances

Isolated test copies of OpenChamber for checks on throwaway instances. They never touch the live OpenChamber config. From the repo root, use PowerShell 7.4 or newer on Windows, Ubuntu in WSL for `h`, the installed dependencies in `node_modules`, and Linux Node under `spike/linux-node/`. Build with `npm run build` first.

| Name | Runtime | Local listen port |
| --- | --- | --- |
| `h` | Ubuntu on WSL | 47201 |
| `p` | Windows | 47202 |
| `q` | Windows | 47203 |

```powershell
pwsh -NoProfile -File tools/scratch/guard.ps1 baseline
pwsh -NoProfile -File tools/scratch/start.ps1 -Name p
pwsh -NoProfile -File tools/scratch/start.ps1 -Name q
pwsh -NoProfile -File tools/scratch/start-linux.ps1
pwsh -NoProfile -File tools/scratch/guard.ps1 check
pwsh -NoProfile -File tools/scratch/stop.ps1 -Name q
pwsh -NoProfile -File tools/scratch/stop.ps1 -Name p
pwsh -NoProfile -File tools/scratch/stop.ps1 -Name h -Cleanup
```

The idle baseline takes three minutes and records the live roots while no scratch process runs; `check` compares against it after each step. It tolerates the live app's own files in `~/.config/openchamber` (including `message-search.sqlite` with `-wal` and `-shm`), the desktop app's cache folders, and the `log/`, `shell/` and `snapshot/` folders under `~/.local/share/opencode`. Retake the baseline when the live app changed.

Instance data lives under `spike/scratch-e2e/`; the Linux instance uses an owner-only temporary directory on the WSL filesystem. Each stop kills the instance's process tree and every process whose command line (Windows and WSL) or environment or working directory (WSL) names the instance's folder, then fails unless none of them runs and nothing listens on the instance's port.

`pair.mjs` and `login.mjs` create device links and password sessions on a scratch instance.
