# Phase 0 scratch test results, F4b

## Summary

- **S2:** Headless startup and backend restart passed on Windows and WSL serve. Kill recovery started in 13.155 s and 12.574 s respectively. Packaged desktop remains blocked.
- **S3:** `200/401/401` for valid/missing/revoked bearer with direct HTTP and the reverse proxy. WSL NAT needed a transparent TCP hop for direct HTTP. Limits: 64,000 body characters and an 81,920-byte JSON envelope.
- **S4:** Serve emitted notification events to Chromium; call 11 in 99 ms returned `429`. No toast observed; native desktop and phone push remain blocked.
- **S5/S6:** Work Status refreshed with the main panel closed in 1,120 ms; the phone Workspace opened the panel and its counter advanced. Both have screenshots.
- **S7:** Windows directory watch saw five events. The bearer inherited broad Windows ACLs, and WSL's Windows-backed file reported `0777`.
- **S9:** Paired auth obtained the v2 lists: one built-in provider, 11 free chat models, seven agents. The probe used a legacy providers URL and misread the agent envelope.
- **S10:** The preset and imported theme matched; the missing ID was absent. Import assigned its own ID.

## Isolation

On the initial run, the guard stopped `b` and `l` after reporting changes to live `settings.json` and `apns-tokens.json` (`spike/evidence/b/guard.log:92-106`). OpenChamber build: `2.8.2-canary.20261127.33` (`spike/harness/RESULT.md:5`).

The initial guard compared file size and modification time; it established file changes, not which process wrote them.

A follow-up check reproduced both changes with every scratch instance stopped. Per-key hashes found desktop updates only to `activeProjectId` and `lastDirectory`; `apns-tokens.json` changed during phone push registration. The guard was then updated the guard to distinguish these live-app writes, checked that it still rejects a `fontSize` change, and took a fresh baseline before F4b resumed. F4b did not reset that baseline.

All resumed test-step guards were clean. The combined Linux/transport runner reached its 590 s timeout after the final S3 result, its guard, and proxy teardown. S7 finished independently. The standalone handoff check confirmed `/health` `200` and OpenCode ready on both `b` and `l`, no listener on `47106`, and a clean guard. See `spike/evidence/b/handoff-state.json` and `spike/evidence/b/guard.log:429-449`.

## S2. Headless service lifetime

**Method.** Check the service log before the first request and inspect `/info`. Verify the reported PID belongs to that instance's probe, kill that process, wait for a new `starts.log` line without making an HTTP request, then check `/info`. Stop and restart each backend with its harness launcher, with no browser running.

**Observed.** On `b`, install returned `201` and the `service` grant returned `200`. The first `starts.log` timestamp was 77 ms after the grant request began, before a bridge request. `/info` matched `spike/scratch/b/openchamber-data/guest-data/sync-probe` and its expected instance root `spike/scratch/b/openchamber-data`. After PID `53008` was killed, PID `23776` logged its start at 13.155 s; the test observed the new line at 14.262 s without polling the bridge. `/info` subsequently returned `200` and the new PID with both paths unchanged. Two backend launch attempts wrote new service PIDs `60712` and `12820` with no browser or bridge client. The first launch left the test waiting on a captured process pipe; stopping that test ended its launch tree. The guard stopped the second launch before the post-restart `/info` read. On `l`, `POST /api/guests` returned `201`; capability grant and service checks were not run after the guard failure.

**Resumed Windows observation.** The next harness start wrote PID `53480` to `starts.log` 1.310 s after the harness PID file, and 29.413 s before the first post-restart `/info` request. That call returned the matching probe PID and scratch paths. No browser was connected.

**Resumed Linux observation.** The installed guest persisted from the earlier attempt. The grant returned `200` and logged first startup 75 ms after the grant request began. `/info` matched `l`'s scratch data directory and instance root. After killing PID `77672`, PID `78136` logged its start after 12.574 s; the passive watcher saw it after 12.661 s. `/info` then returned `200` for the new PID with unchanged paths. After `stop.ps1` / `start-linux.ps1`, `starts.log` recorded PID `79158` 25.977 s after the Windows harness PID file and 4.552 s before the first `/info` request, which returned the same PID and paths with no browser connected.

**Verdict.** Windows serve and WSL Linux serve pass passive activation, path resolution, recovery after a kill and backend restart. Packaged desktop is blocked because native Windows integration is not isolated by a scratch Chromium profile (`research/notes/phase0-prep.md:18-22`).

**Evidence.** Under `spike/evidence/b/`: `setup-{b,l}-{install,grant}.json`, `s2-{b,l}-{kill,restart}.json`, `s2-b-starts.log` and `guard.log`.

**Inference.** Windows and Linux serve can run the sync service without a UI and the host can respawn it. The plan's native-desktop coverage remains open.

## S3. Peer bridge and reverse proxy

**Method.** Create a password-protected `b` pairing link with `spike/harness/pair.mjs`, redeem it via `l`'s `POST /peer/redeem`, and call `b`'s `/info` through `l`'s `POST /peer/call` with a valid, missing and revoked bearer. Revoke with `DELETE /api/client-auth/clients/:id` using a management UI session. Target bridge calls use no cookies (`spike/ext/src/service/peer.ts:96-107`). The reverse proxy forwards `Host`, `X-Forwarded-For` and `X-Forwarded-Proto`; it records credential presence and status only. Payload cases isolate the inner string limit from the encoded envelope limit.

**Topology observed.** The literal WSL-to-Windows loopback link failed during redemption: service `502` with a fetch `TypeError`. WSL was in NAT mode and did not share the Windows listener's `127.0.0.1`. A listener on the WSL virtual adapter, port `47106`, forwarded unmodified TCP to Windows loopback for the direct-HTTP trial; for the reverse-proxy trial, the same listener forwarded HTTP with the nginx-style headers above. The test made no firewall, interface or WSL configuration changes.

**Direct HTTP auth observed.** Linux probe redemption returned `200` over the transparent TCP path. The target `/info` call returned bridge/service `200/200` with the stored bearer, and bridge `401 {"error":"UI authentication required","locked":true}` with no bearer or after revocation. The management revocation returned `200 {"revoked":true,…}`. A Windows-side client calling the original Windows loopback origin without cookies reproduced the target bridge statuses `200/401/401`.

**Reverse proxy auth observed.** A separate pairing redeemed through the HTTP proxy (`200`), accepted the valid bearer (`200/200` bridge/service), and refused missing auth (`401`). After the direct management API revoked it (`200`), the proxy path refused the same stored bearer (`401`). The `l` probe's own handler status stayed `200`; the nested status is `b`'s answer.

**Bridge size observed, direct and through the proxy.** Inner body strings of 63,999 and 64,000 ASCII characters (64,046 and 64,047 wire bytes) returned HTTP `200` from both bridge and service. An inner 64,001-character body returned bridge `400 {"error":"invalid-request"}`. Holding the inner string at 64,000 UTF-16 code units and using mixed ASCII and multibyte characters, an 81,920-byte JSON envelope passed (`200`); 81,921 bytes returned `413`. Both paths had the same thresholds.

**Verdict and evidence.** Pass for valid/missing/revoked bearer both with and without the HTTP reverse proxy. A literal WSL-to-Windows loopback connection was unavailable; the direct-HTTP service trial used a transparent TCP hop and was corroborated by a Windows loopback client. Evidence under `spike/evidence/b/`: `s3-wsl-direct.json`, `s3-tcp-relay.json`, `s3-reverse-proxy.json`, the corresponding `*-sizes.json`, and `s3-reverse-proxy-audit.json`, which records zero cookies across all eight proxied bridge requests. Proxy code: `spike/tests/b/proxy.mjs`.

**Inference.** The paired bearer passes password-protected hub auth via these two HTTP paths and revocation takes effect on the next call. The 64,000-character field cap and the 81,920-byte envelope cap both apply: serialize and size each page before sending it.

## S4. Notification delivery on serve

**Method.** Redeem a link from `b` via its `POST /self/bearer`. Use `POST /notify` with `showWhenFocused:true` while a logged-in Playwright page is focused; capture the actual browser toast or SSE event. Then issue 11 sequential calls in one 10 s window.

**Blocked cases.** Native desktop focused/unfocused and on/off cases need an isolated Windows guest; a scratch Electron profile on the owner's account does not isolate protocol, login-item, tray and shortcut setup (`research/notes/phase0-prep.md:18-22,81`). Native phone push requires a paired native phone and push setup and is reserved for Phase 2.

**Observed on serve.** Self redemption returned `200`. `/notify` returned service `200` and own-instance emit `200 {"delivered":true}`. The visible, focused Chromium page received `openchamber:notification` on `/api/openchamber/events` 130 ms after the request started. The event carried `showWhenFocused:true` and `desktopNotificationDelivered:false`. No toast was visible within the 3.5 s observation window.

**Verdict.** Serve event delivery and rate-limit measurement pass. An 11-call burst took 99 ms: calls 1–10 returned emit `200`, then call 11 returned `429 {"error":"too many notifications"}`. The outer bridge and probe handler still returned `200`; the emit code is nested. Native desktop and phone push remain blocked as above.

**Evidence.** `spike/evidence/b/s4-self.json`, `spike/evidence/b/s4-web-notification.json` and `spike/evidence/b/s4-notification-rate.json`.

**Inference.** Serve can send a UI event through the own-instance bearer. The emit response on its own establishes neither a toast nor native delivery.

## S5. Work Status with the extension panel closed

**Method.** Open a real scratch chat in wide Playwright Chromium, find the host-rendered Sync Probe Work Status section, call `POST /counter`, and time the new label. Check for the absence of the main probe iframe and take a screenshot.

**Observed and verdict.** Pass. At 1600 × 940, Work Status showed `Sync Probe` and `sync-probe: 0` in the real scratch chat. `/counter` returned `200 {"counter":1}`. A DOM observer saw `sync-probe: 1` after 1,120 ms from the request start (1,116 ms after the response), inside the configured 5 s interval. No Sync Probe iframe was mounted.

**Evidence.** `spike/evidence/b/s5-work-status.png`, `spike/evidence/b/s5-work-status.json`, `spike/evidence/b/s5-session.json`; manifest interval in `spike/ext/package.json:20-26`.

**Inference.** The host-rendered Work Status section can surface a sync inbox count independently of the extension panel.

## S6. Mobile Workspace panel

**Method.** Use a separate Playwright Chromium touch context at `/?surface=mobile`, open Workspace and select Sync Probe. Tap Counter +1; compare the frame's response to `/info` on the same instance. Take a screenshot.

**Observed and verdict.** Pass. At 390 × 844, the resolved surface was `mobile`. Sync Probe opened from Workspace. Tapping **Counter +1** refreshed the frame's status to HTTP `200` with counter `2`, up from `1`. A separate `/info` call confirmed `2`.

**Evidence.** `spike/evidence/b/s6-phone-panel.png`, `spike/evidence/b/s6-phone-panel.json`.

**Inference.** The hosted phone layout can render the extension and call its service on the instance, sufficient for the probe-level Phase 0 check.

## S7. Windows watcher and bearer file permissions

**Method.** Watch `b`'s scratch instance directory with Node `fs.watch`. A separate Node process writes the existing `preferences.json` bytes to a temporary sibling and renames it over the original. Inspect `icacls` on the Windows `self.json` and `stat` on the Linux `peer.json`.

**Windows watch observed.** The two processes had distinct PIDs. The final file matched the initial bytes. The directory watcher saw five relevant events and zero other events in the 1.2 s observation window, in this order: `rename` temp, `change` temp, `rename` `preferences.json`, `rename` temp, `rename` `preferences.json`.

**Bearer files observed.** Windows `icacls` on `self.json` showed inherited full access for Administrators and SYSTEM, modify for Authenticated Users, and read/execute for Users. WSL `stat` on `peer.json` under a Windows drive mount (`/mnt/<drive>`) reported `777 -rwxrwxrwx` on a `v9fs` mount, despite the probe's requested `0600` and `chmod` (`spike/ext/src/service/peer.ts:75-80`). This was the Windows-backed WSL mount; a native Linux filesystem was not tested.

**Verdict and evidence.** Pass for the plan's watcher and ACL-recording criteria. The observed files do not provide private bearer storage. `spike/evidence/b/s7-windows-watch.json`, `spike/evidence/b/s7-bearer-permissions.json`.

**Inference.** Debounce the directory events and re-read rather than interpreting each event as a logical write. Store full client bearers behind a deliberate private Windows ACL or an OS credential store, and verify effective permissions rather than assuming `0600` works on a mounted filesystem.

## S9. Own-instance provider and agent catalog

**Method.** Call `b`'s `GET /models` after `POST /self/bearer`. The probe calls `GET /api/config/providers` and `GET /api/agent`. Read those routes and the v2 `GET /api/model` and `GET /api/provider` directly with the same paired bearer and no cookies. Record payload keys, public IDs and counts; omit header and settings values.

**Observed.** The probe returned HTTP `200` with `supported:false`: the legacy `GET /api/config/providers` returned `404` with an empty body, and `GET /api/agent` returned `200` but the probe's array-only parser yielded `names:null`. With the paired bearer, all three v2 routes returned `200` and `{"location":{"directory":"…"},"data":[…]}`:

| Route | `data` observed |
|---|---|
| `GET /api/agent` | 7 entries: `build`, `general`, `explore`, `compaction`, `title`, `summary`, `plan`; fields include `id`, `name`, `request`, `description`, `mode`, `hidden`, `permissions`. |
| `GET /api/model` | 11 chat models, all from `opencode`, all with zero input/output cost in their returned metadata. Includes `big-pickle` and `deepseek-v4.1-flash-free`. Entries include `id`, `modelID`, `providerID`, `type`, `name`, and `cost` tiers. |
| `GET /api/provider` | One built-in provider, `opencode` / `OpenCode`; fields `id`, `integrationID`, `name`, `activation`, `package`, `settings`. |

**Verdict and evidence.** Pass with a route/parser correction for Phase 1: model and agent lists were obtained with the paired bearer, though the spike's `/models` implementation did not parse them. `spike/evidence/b/s9-probe-models.json`, `spike/evidence/b/s9-own-api-shapes.json`.

**Inference.** Use `/api/model`, `/api/agent` and optionally `/api/provider`, parse `data`, and scope by the workspace's location when checking compatibility. A provider entry is not a model list, and an empty user provider configuration can still supply built-in free models. The probe used a full paired bearer; the restricted SDK `opencode` role's documented allowlist excludes these routes (`research/vendor/sdk/package/GUEST_SERVICES.md:671-683`).

## S10. Theme existence

**Method.** Import a scratch theme via `POST /api/config/themes` using a vendor preset with a unique ID and name. Check `GET /themes/:id` for the built-in `catppuccin-dark`, the imported ID, and an absent ID.

**Observed and verdict.** Pass. Import returned HTTP `201`; it assigned `imported-vscode-f1d7f8abcf19e77e24b83fb0` instead of the submitted `phase0-f4b-imported`, and the assigned ID's JSON file existed. All three probe calls returned `200`: `catppuccin-dark` had `exists:true, builtin:true`; the assigned ID had `exists:true, builtin:false, custom.found:true`; `phase0-f4b-missing` had `exists:false`. The service bundled 62 built-in IDs and scanned one imported file.

**Evidence.** `spike/evidence/b/s10-import.json`, `spike/evidence/b/s10-theme-lookups.json`.

**Inference.** Check the actual saved theme ID returned by the import API. Probe results support matching a known preset and a valid imported file; the host's last-valid cache and cross-version preset differences remain separate cases.
