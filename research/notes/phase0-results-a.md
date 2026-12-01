# Phase 0 results: Windows scratch instance a (F4a)

## Summary

- **Guard incident resolved:** the original guard stopped the run at round 32. A follow-up check reproduced the live desktop settings churn with all scratch instances stopped, tightened the allowlist to specific volatile settings keys, and took a fresh snapshot. F4a restarted scratch `a` and passed the new guard at startup.
- **S1 failed:** 49/50 clean rounds met both adoption and retention criteria; 0/50 racing rounds retained all writes. The old compatibility value replaced the acknowledged font base and cleared the web slot in 33/50 races.
- **Themes:** all 12 writes tested. A base palette edit cleared the explicit theme; web/mobile palette edits rewrote the corresponding explicit selection.
- **S8 recorded all 165 keys:** 129 live in observed client state, 24 live in the parsed settings snapshot only, 10 required reload, and 2 were ignored by the observed UI state. Both removal cases were tested.
- This Windows canary uses **Node `fs.watch`** for settings, with timed settling and polling fallback. The skipped `@parcel/watcher` install script did not prevent loading the Windows prebuilt binding, and the settings watcher does not use that package.
- Final guard was clean and scratch `a` was left running and ready.

## Isolation and setup

The test used `@openchamber/web` `2.8.2-canary.20261127.33` and a headless Chromium executable from the already-installed Playwright cache. Playwright was installed under `spike/tests/`. With the scratch UI session, extension install returned HTTP 201, the `service` grant returned HTTP 200, and the bridge and its inner `/info` both returned HTTP 200. Scratch browser initialization used redirected home, app data and temp paths. The browser and the extension were used only against `a`. Evidence: `spike/tests/a/{common,setup,inspect}.mjs`, `spike/evidence/a/browser-baseline.json`, and `spike/fronts/F4a.log`. API contracts: `research/notes/phase0-prep.md:32-56`.

The original guard returned clean after clean rounds 1–31 and after the independent native watcher check. At round 32 it returned exit 1 when the live `settings.json` changed. The browser closed and `spike/harness/stop.ps1 -Name a` stopped seven scratch processes. That interrupted trial was excluded. A follow-up check saw `activeProjectId` and `lastDirectory` change in live settings with all scratch instances stopped and separately observed live `apns-tokens.json` churn. The guard now records settings key hashes and allows only churn in `activeProjectId`, `lastDirectory`, `desktopWindowState`, or `projects`; a test confirmed that a `fontSize` edit fails the guard on a temp copy. F4a reused the new snapshot. Evidence: `spike/evidence/a/guard-stop.txt`, `spike/fronts/F4a.log`, and `spike/harness/guard.ps1`.

## Watcher path

The installed server subscribes the settings runtime through `spike/node_modules/@openchamber/web/build/server/lib/server-frame/feature-folder-watches.js:21-34`; settings file state sets a 1,000 ms delay and forwards an optional watch implementation (`.../settings/settings-file-state.js:105-135`). The default implementation uses `node:fs` `watch`, schedules the fingerprint after a folder event, waits for a second stable fingerprint, and schedules continuous fallback checks if there is no watcher. It also has a 30,000 ms safety check that rearms the watcher (`.../fs/folder-change-watch.js:1-96`; upstream paths: `research/vendor/openchamber/packages/web/server/lib/fs/folder-change-watch.ts:1-136`, `settings/settings-file-state.ts:141-179`, `server-frame/feature-folder-watches.ts:34-45`).

An independent rename using the installed helper and a wrapper around real Windows `fs.watch` showed a native event at 1–2 ms, changed fingerprints at 1,010 and 2,019 ms, and the change callback at 2,019 ms. The same diagnostic separately loaded and subscribed with `@parcel/watcher`, proving its prebuilt binding worked independently of the settings path. In live a rounds 1 and 2, the browser received settings SSE at 2,154 and 2,033 ms without independent backend polling first, consistent with the native-event settling sequence. There was no direct tracing inside the live server process. Evidence: `spike/evidence/a/watch-native.json`, `spike/evidence/a/s1-clean.jsonl`.

**Inference:** A normal global install of the same package on this Windows machine should take the same settings watcher path because its compiled code selects Node `fs.watch`; this was not tested by installing globally. The skipped `node-pty` install script concerns terminal functionality, which was not exercised (`spike/harness/RESULT.md:3-8,44-46`). These timings are for this Windows scratch canary, not for poll-only operation or Linux.

## S1: preference writer and real UI saves

**Method.** The probe read the exact `fontSize@web` slot for `expect`, then alternated 105 and 115. A logged-in Playwright page measured adoption in its actual UI Zustand store. Rounds 1–2 waited for the page before making an independent settings GET to observe the watcher; rounds 3–50 polled `GET /api/config/settings?surface=web` alongside the page. Between probe writes, Playwright clicked **Show reasoning traces** on the real Chat settings screen and confirmed the browser's settings PUT, the persisted API value, and the surviving font size. Timings are from just before the bridge read of `expect`. The guard ran after each round.

| Measurement | Guard-cleared rounds | Min / median / max |
|---|---:|---|
| New `fontSize` in the open page | 49/50 | 916 / 1,132 / 2,218 ms |
| New `fontSize` from independently polled API (rounds 3–50) | 48/48 | 9 / 11 / 22 ms |
| External-settings event in the open page | 49/50 | 881 / 1,097 / 2,154 ms |
| New `showReasoningTraces` confirmed through API and page | 49/50 | 280 / 305 / 337 ms (API) |
| Probe value still present after the UI save | 50/50 | No losses observed |

For rounds 1–2 the API was first queried after page adoption, at 2,223 and 2,080 ms. Those observations are upper bounds for API availability. All 50 real UI saves returned HTTP 200 with the expected checkbox in the request. In the first resumed round (32), the API saw the font in 20 ms but the page held the old font and received no matching event within 3 s. The UI showed its new checkbox value but the API still had the old value after 3 s despite the HTTP 200. The immediate cause of the startup-round anomaly was not isolated. Evidence: `spike/evidence/a/s1-clean.jsonl`, `spike/evidence/a/s1-settings-chat.png`, `spike/tests/a/s1-clean.mjs`; checkbox source: `research/vendor/openchamber/packages/ui/src/components/sections/openchamber/ChatSettings.tsx:193-200`.

**Racing method.** A Node worker recreated the desktop shell's whole-file read/geometry mutation/temp/rename sequence and Windows retry policy, without the settings lock or an injected delay. A logged-in web page clicked the same checkbox while the probe changed both the `fontSize` base and its `web` slot. The worker ran continuously during each round, stopped at the end of the contention window, and the runner checked both settings files, the API, the browser store, and the last successful shell write after settling. Sources: `spike/tests/a/{shell-writer,s1-race}.mjs`; `research/vendor/openchamber/packages/electron/main.mjs:655-680`, `windows-file-replace.mjs:7-49`, and `window-state.mjs:15-32`.

**Observed failure example.** Racing round 2 started with base `120`, web slot `105`, and compatibility copy `120`. The probe returned `written` for base `125` and web slot `115`. The shell worker had read the old `120` compatibility copy. The final preference had base `120` with a new timestamp and no web slot; API and page both returned `120`. This is consistent with stale compatibility-copy promotion, which `settings-reconciliation.ts:60-76` implements for changed profile keys in `settings.json`. In racing round 4 the real checkbox save returned HTTP 200 for `false`, while the final profile was again `true` with a new timestamp. Evidence: `spike/evidence/a/s1-race.jsonl`, including both files before and after each loss.

**Racing results.** The shell worker completed 68,489 renames across 50 rounds; its last `desktopWindowState` survived in 50/50. The probe returned `written` for both slots in 50/50; 17/50 retained both after the race. In the other 33 rounds, the old base present in the raw writer's compatibility copy returned with a new timestamp and the web slot disappeared. All 33 had briefly shown the requested web font (245–485 ms), which was then reverted. The runner checked browser timing after waiting for the UI save response; it cannot establish first-adoption time in the other 17 rounds.

The UI returned HTTP 500 in 33/50 rounds, with `Settings files kept changing during external reconciliation` and `settings.json changed during publication` observed in the scratch server log. The remaining 17 saves returned HTTP 200 and all reverted to the old checkbox value with a new preference timestamp. Overall, 0/50 rounds kept all three writers' intended changes. Before/after files and shell compatibility readings for all 50 rounds are in `spike/evidence/a/s1-race.jsonl`. The rapid worker is a synthetic stress case; these are not measured resize-failure rates from packaged Electron.

**Verdict: fail.** The clean trial missed the all-round target and the racing trial lost acknowledged writes. The theme observation requirement was met.

**Inference:** An immediate API read-back does not establish that the UI refreshed or that a later reconciliation will preserve the value. Keep post-apply read-back and the review-only fallback. Never writing `settings.json` from the extension does not isolate it from that file's unlocked writer, because reconciliation can promote a stale compatibility copy into `preferences.json`.

### S1 theme group

The probe wrote each slot in successive base, `web`, and `mobile` passes. `s1-theme.jsonl` records the full preferences document before the write, after the probe's rename, and after reconciliation; it also records each surface's API values and each page's active selection and palettes. Screenshots: `spike/evidence/a/theme-*.png`. Both pages got a settings event in every case, in 1,016–2,225 ms. Details below are additional reconciler effects after the probe write.

| Probe write | Value | Extra effect in `preferences.json` | Web selected / mobile selected |
|---|---|---|---|
| `themeId@base` | `github-light` | None | `openchamber-light` / `openchamber-light` (system mode) |
| `useSystemTheme@base` | `false` | None | `github-light` / `github-light` |
| `lightThemeId@base` | `github-light` | Deleted base `themeId` | `github-light` / `github-light` |
| `darkThemeId@base` | `github-dark` | None | `github-light` / `github-light` |
| `themeId@web` | `github-light` | None | `github-light` / `github-light` |
| `useSystemTheme@web` | `false` | None | `github-light` / `github-light` |
| `lightThemeId@web` | `github-light` | Rewrote `themeId@web` timestamp, same value | `github-light` / `github-light` |
| `darkThemeId@web` | `github-dark` | Set `themeId@web` to `github-dark` | `github-dark` / `github-light` |
| `themeId@mobile` | `github-light` | None | `github-dark` / `github-light` |
| `useSystemTheme@mobile` | `false` | None | `github-dark` / `github-light` |
| `lightThemeId@mobile` | `github-light` | Rewrote `themeId@mobile` timestamp, same value | `github-dark` / `github-light` |
| `darkThemeId@mobile` | `github-dark` | Set `themeId@mobile` to `github-dark` | `github-dark` / `github-dark` |

**Inference:** Treat the four theme fields as a single review/apply group per slot. Compare the resolved theme and all group slots after the watcher runs; a matching individual palette setting did not guarantee the explicit selection stayed the same.

## S8: per-key adoption and removal

**Method.** The harness selected the 165 keys enumerated in design §6.2's on, conditional-on and opt-in categories, and checked them against the installed server's `settings-registry.json`. It wrote one changed value per key using a base slot or the available `web` slot and polled the matching settings API surface and the open web page for up to 3 s. For the desktop-only `openLinksInBrowserPanel`, it queried the desktop settings API. It read the post-reload page after its initial settings sync. It used existing app stores, theme state and persisted client settings when available; otherwise it read the parsed `openchamber:settings-synced` snapshot. A matching snapshot shows the page received the setting; it does not prove that a feature consumed it. Sources: `spike/tests/a/{catalog,s8,common}.mjs`; `research/vendor/openchamber/packages/ui/src/lib/persistence.ts:191-203,588-607`. Evidence: `spike/evidence/a/s8.jsonl` and `spike/evidence/a/s8-*.png`.

**Visual evidence.** The 18 PNGs include live appearance, font, chat, file and sidebar controls. For example, `s8-fontSize.png` shows 135%, `s8-chatWidth.png` shows Wider selected, and `s8-fileTreeSide.png` shows Left selected. `s8-sidebarViewMode.png` shows the resulting sidebar on the empty scratch workspace. The palette cases record both the selected palette and the active color scheme, so an inactive dark palette does not count as a live background change.

**Known context dependency.** With `chatRenderMode=sorted`, `activityRenderMode=summary` was present in the settings API but the UI read `collapsed` live and after reload. The UI parser explicitly returns `collapsed` for `sorted` (`research/vendor/openchamber/packages/ui/src/lib/settings/parsers.ts:412-418`). This is an observed sibling-setting override, not a missing event. The initial corner radius case demonstrated the backend clamp from 120 to 32; the focused run uses an in-range radius (`research/vendor/openchamber/packages/web/server/lib/settings/settings-helpers.ts:1091-1092`).

**Results.** In the final per-key classification the probe accepted all 165 writes and the relevant API returned the requested value within 3 s for 165/165 (10–338 ms, median 20 ms). After the focused rechecks, 129 matched a directly observed app store, theme preference or persisted page value live; 24 matched the parsed client snapshot live without a separate feature read; 10 matched a directly observed store only after reload; 2 still differed in the observed UI state after reload. All measured live page matches took 1,047–2,485 ms (median 2,071 ms).

The reload-only keys were `gitmojiEnabled`, `defaultFileViewerPreview`, `autoCreateWorktree`, `defaultModel`, `defaultVariant`, `defaultAgent`, `chatsDefaultModel`, `chatsDefaultVariant`, `chatsDefaultAgent`, and `zenModel`. The focused run read a current model and its supported variant from `/api/model` after the original `/api/config/providers` lookup returned HTTP 404; it also used the actual config-store readers for those defaults (`research/vendor/openchamber/packages/ui/src/stores/config/defaults.ts:177-209`). Evidence: `spike/evidence/a/s8-recheck.jsonl`, `s8-recheck-baseline.json`, and `s8-models.json` in that directory. `openLinksInBrowserPanel` reached the desktop API and the web page's store live; its desktop-shell link behavior was not exercised.

The two observed UI overrides were `activityRenderMode` in sorted chat, described above, and `workStatusHiddenSectionsExplicit`: API and page snapshot had `true`, but the UI store held `false` live and after reload. The explicit flag's direct UI write is a no-op; its sibling `workStatusHiddenSections` applies the flag while updating the list (`research/vendor/openchamber/packages/ui/src/lib/settings/registry.ts:368-387`).

**Removals.** Both probe calls returned `removed`, and `/prefs/read` confirmed the requested slot was gone.

| Removed | API before → after | Open page before → after | After reload |
|---|---|---|---|
| `fileTreeSide@base` | `left` → field absent | `left` → `left` | `left` |
| `fontSize@web` | `135` → base `120` | `135` → `120` | `120` |

**Verdict: pass for the observation requirement.** The [165-row backend/live/reload table](../../spike/evidence/a/s8-table.md) includes the actual classifications, timing and exceptions; source rows and removal records are in `spike/evidence/a/s8.jsonl` and `spike/evidence/a/s8-recheck.jsonl`. The final `GET /health` on scratch `a` returned `ok` with OpenCode ready, then `guard.ps1 check` exited 0.

**Inference:** Keep API read-back distinct from page adoption. Present reload requirements explicitly, and do not promise a visible reset when removing a base field: this browser retained its stored file-tree side even across reload. Keep sibling-dependent settings grouped, or probe their effective combination before marking an apply successful.
