# Phase 0 results

Run 2026-11-27 on scratch `openchamber serve` instances (`@openchamber/web` 2.8.2-canary.20261127.33, Node 26.13.1): two on Windows, one on WSL Ubuntu. Method and full evidence: `phase0-results-a.md` (S1, S8) and `phase0-results-b.md` (S2 to S7, S9, S10); setup facts: `phase0-prep.md`. The throwaway test code and screenshots lived in the unpublished `spike/` folder. No live config was written: an isolation guard compared the owner's live OpenChamber and OpenCode folders after every step; its two stops were traced to the owner's own running app (project switches and phone push registration) with every scratch instance stopped.

| # | Check | Result |
|---|---|---|
| S1 | Narrow `preferences.json` writer against a live UI | **Pass in normal use, fail under the desktop race.** 49/50 rounds: value in the open page in 0.9 to 2.2 s (median 1.1 s), API in about 11 ms, no write lost; the one miss was the first round after a restart and is unexplained. Against a script that mirrors the desktop app's unlocked `settings.json` writer (`openchamber/packages/electron/main.mjs:655-683`) in a tight loop: 33/50 rounds reverted the probe's write to the old value and dropped its surface slot, and OpenChamber's own UI saves were lost or failed (HTTP 500) the same way. Cause: the reconciler promotes the stale compatibility copy the shell writes back (`settings-reconciliation.ts:60-76`). |
| S1 themes | 12 theme writes | Recorded. A base `lightThemeId` write deletes the base `themeId`; a `darkThemeId@web` write sets `themeId@web`. Theme keys must be applied and compared as one group. |
| S2 | `keepRunning` with no client | **Pass** on Windows and Linux `serve`: starts with the backend, back 13.2 s (Windows) and 12.6 s (Linux) after a kill, starts again after a backend restart. Desktop app not tested (below). |
| S3 | Instance to instance | **Pass.** A service redeems a pairing link and calls another instance's bridge: valid bearer 200, missing 401, revoked 401, directly and behind a reverse proxy. Limits: 64,000 body characters, 81,920-byte envelope. |
| S4 | Notifications | **Partial.** The emit route with a self bearer reaches an open page as `openchamber:notification` in 130 ms; 11th call in 10 s returns 429; no toast seen in a browser. Native desktop alert and phone push not tested. |
| S5 | Work Status line | **Pass.** Shows with the panel closed, updates in 1.1 s. |
| S6 | Phone layout | **Pass.** Panel opens from the phone workspace at `/?surface=mobile` and calls its service. |
| S7 | Watcher and token file | `fs.watch` sees a temp-and-rename from another process. **Token file needs hardening:** it inherits the folder's ACL on Windows (other signed-in users could modify it on a non-profile drive) and is mode 0777 on a WSL `/mnt` drive. |
| S8 | 165 catalog keys | **Pass.** 165/165 reach the API within 3 s (median 20 ms). 153 live in the open page, 10 only after a reload (`gitmojiEnabled`, `defaultFileViewerPreview`, `autoCreateWorktree`, the `defaultModel`/`defaultVariant`/`defaultAgent` and `chatsDefault*` groups, `zenModel`), 2 overridden by a sibling (`activityRenderMode` under `chatRenderMode: sorted`; `workStatusHiddenSectionsExplicit`, set through `workStatusHiddenSections`). Removing a base value does not reset an open page, not even after reload (`fileTreeSide`). |
| S9 | Models and agents | **Pass with a self bearer.** OpenCode v2 `GET /api/model`, `/api/provider`, `/api/agent` on the own instance with a paired bearer; the service's `opencode` role cannot read them (`sdk/package/GUEST_SERVICES.md:670-683`); the old `/api/config/providers` is 404. |
| S10 | Theme exists | **Pass.** Built-in id list plus `themes/*.json`; an imported theme gets an id assigned by OpenChamber. |

Not tested, and why: anything that needs the packaged desktop app (service under the desktop app, native alerts, the real window-resize race). The installed app re-registers its Windows login item and `openchamber://` handler at start even with scratch data and profile folders (`phase0-prep.md` §1), which would touch the owner's own install. Windows Sandbox is not enabled on the test PC. Phone push needs a real paired phone.

## What changes in the design

1. **Verify every apply after the fact.** Read back at 3 s and again at 15 s. If the item returned to its value from before the apply, re-apply once; if it reverts again, mark it "did not stick" and stop. A value that comes back to the pre-apply value within that window is never published as a local edit. The race lives in the desktop app only: `serve` instances have no shell writer.
2. **Theme and sibling groups apply as one unit**, and the member re-snapshots the whole group after the reconciler settles, so its side effects are not seen as local edits.
3. **Reload-only keys** say "takes effect after a reload" in the review.
4. **No removals** (confirmed).
5. **Model checks need a self bearer**: optional per machine, set up with a pairing link of the machine's own instance.
6. **Token files** get an explicit owner-only ACL on Windows and mode 0600 elsewhere; the service refuses a data dir on a WSL `/mnt` drive.

## Upstream

The desktop app's `settings.json` writer (`mutateSettingsRoot`, `main.mjs:671-681`) does not take the backend's `settings.json.lock`, so a window move, resize or splash-colour update that overlaps a settings save can revert that save. This affects OpenChamber's own UI saves, not only outside writers. Worth an upstream issue with the reproduction above; not filed (needs the owner's go).
