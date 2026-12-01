# Phase 1 scratch end-to-end run

The run uses the installed OpenChamber canary, a WSL hub, and two Windows member instances. Setup, guarded steps, and cleanup are in `tools/scratch/README.md` and `test/e2e/run.mjs`. Raw evidence lives under the gitignored `spike/evidence/p11/`.

## Direct repo-folder run

Evidence: `spike/evidence/p11/run-512c37ca/`.

- **Step 1: pass.** All three accepted the repo folder with HTTP 201 and reached service `ready` with no browser open. The host rejected a manifest requiring a future version. The WSL-to-Windows TCP hop answered HTTP 200. `install.json`, `wsl-windows-hop.json`.
- **Step 2: fail in this run.** Group creation, both joins, the hub self link, and seed ran. The first-review wait expired: the WSL host stopped answering a bridge call, and the second member stayed in `awaitingSeed`. The host watches local installs recursively and rearms its watcher every 30 seconds; the resulting stall under WSL is the current hypothesis, based on `research/vendor/openchamber/packages/web/server/lib/guests/package-watch.ts:90-95` and `research/vendor/openchamber/packages/web/server/lib/fs/folder-change-watch.ts:33,91-118`. `results.json`.
- **Step 3: fail in this run.** The second member did not receive the desktop-font proposal. The Windows hosted UI selectors were subsequently exercised on the scratch instance. `results.json`, `03-settings-failed.txt`.
- **Step 4: fail in this run.** The concurrent-edit conflict did not appear while the second member was still awaiting seed. `results.json`.
- **Steps 5–13:** The direct-root run was stopped during step 5 so the linked checks could continue with a small copy of the same built package on the WSL hub. `manual-cleanup.log`.

## Staged-hub run: all 13 steps pass

Evidence: `spike/evidence/p11/run-be5e9622/` (`results.json`, guard logs 1 to 15 all clean, `cleanup.json`).

The hub `h` ran from a copy of the installed canary, the Linux Node binary and the built extension files on the native WSL filesystem (`tools/scratch/README.md`). With that, the bridge timeouts and the listener that stopped answering its own `/health` did not recur in two full runs (`run-2cf27e31`, `run-be5e9622`). This supports the earlier hypothesis: the stalls came from running the hub from the Windows-backed drive, not from the extension.

- **Step 1: pass.** `p` and `q` installed the repo folder, `h` the staged copy of the same built files, each HTTP 201 and service `ready` with no browser open; a manifest needing a future host version was refused with `host-too-old`. `install.json`, `paired-models.json`, `wsl-windows-hop.json`.
- **Steps 2 to 12: pass.** `02-seeded-values.json`, `03-reviews.json` (proposals on `h` and `q` within 25 s of the settings-screen edit, limit 35 s), `04-conflict.json`, `05-merge.json`, `06-offline.json`, `07-availability.json`, `08-*.png`, `09-recovered.json`, `10-revoke.json`, `11-recreated.json`, `12-*-phone-apply.png`.
- **Step 13: pass** after a harness fix. The earlier failure was a race in the test: it clicked the Work Status toggle before the page had shown the panel, which closed it. A probe showed the review-only warning in Work Status (`probe13-*/2-aria.yml`). `13-work-status.png`.

## Product bug: a `themeId`-only change makes a theme decision stale

Expected (design 6.2 and 6.4): `themeId` is not compared, and a decision goes back to review only when the head revision or the compared local value changed before the click.

Observed: when only `themeId` changes in the local file between the screen read and the click, `/decide` answers `stale` for the theme unit. OpenChamber's settings reconciler writes `themeId` by itself after any external palette write (`research/vendor/openchamber/packages/web/server/lib/settings/settings-reconciliation.ts:91-104`), so this can happen without any user edit.

Cause: the local scan stores the new `themeId` in the snapshot even though the value counts as unchanged (`src/service/rules.ts:198-199`), and the decision hashes cover every key, `compare: false` ones included (`src/service/views.ts:59`, `:113`, `:138`). `/decide` matches those hashes exactly before the compare-aware rule check runs (`src/service/engine.ts:893-894`; the rule itself uses `same`, `src/service/rules.ts:275`).

Evidence: `spike/evidence/p11/probe-theme-*/probe.json`. Two scratch Windows instances; `q` showed a `theme@desktop` proposal; only `themeId` at the desktop slot was written in `q`'s scratch `preferences.json`; the review's `localHash` changed with the same revision and the same compared values; `/decide` with the hashes the screen had shown returned `stale`. The `stale` in `run-e248aaba` step 3 most likely came from this, after the interrupted first review left a theme write and its reconciler rewrite on `q`; full runs where the first review completed did not hit it.

The Task 8 availability check passed independently of sync: a client paired to a scratch Windows member got HTTP 200 from `GET /api/model?types=chat&types=image`. Evidence: `paired-models-p.log`.

## Final staged-hub run on `8e31acb`

`run-29953c1c` passed all 13 steps in one run on `phase1-core`. No product bugs were observed and no harness changes were needed. The run used the built extension files from the final commit.

Evidence: `spike/evidence/p11/run-29953c1c/`. `results.json` records all 13 passes. All 15 guard checks were clean with `SYNC_SCRATCH_PROBE_PORT` unset. `cleanup.json` confirms all three scratch instances stopped, and the follow-up Windows and WSL checks found no remaining run processes or listeners. The native WSL scratch directory was removed.
