# OpenChamber settings sync: design

> Superseded 2026-11-27 by the control view (`2026-11-28-control-view-design.md`). Sections 2 to 4 and the catalog in 6.2 still hold; the hub model in sections 5 and 6 was built, tested and then replaced at the owner's request.

Status: draft 3, 2026-11-27. Draft 2 was approved by the owner; draft 3 folds in the Phase 0 results (`research/notes/phase0-results.md`). Evidence paths are relative to `research/vendor/` unless they start with `research/`, `docs/` or `http`. Full evidence: `research/notes/`.

## 1. Intent

The owner runs OpenChamber on a Windows PC (desktop app) and on an always-on Linux server (`openchamber serve`). More machines may join (a laptop, a macOS or Linux desktop). Phones are clients of an instance.

He wants one add-on that:

- brings an instance to the same settings as another one ("make the server look like my PC");
- tells the other machines when a setting changes on one machine, and asks before it applies it there;
- applies only the settings he picks;
- remembers a "no" as "this setting is different on this machine on purpose";
- works with up to about five machines, where most settings are identical and a few differ per machine.

## 2. Feasibility verdict

**Feasible as a standard OpenChamber extension, on OpenChamber 2.8.1 or newer, for OpenChamber's own profile settings.** Every building block exists; none of them is a settings-sync API, so the add-on combines them. Phase 0 confirmed the building blocks live on Windows and Linux `serve` (`research/notes/phase0-results.md`); the packaged desktop app is not tested yet (section 9).

| Need | What OpenChamber offers | Evidence |
|---|---|---|
| Code that runs with no window open | Extension `service` with `keepRunning: true` is started by the backend at startup, no panel needed; a 15 s check restarts a dead one with 5 s to 5 min backoff; `schedule` gives cron ticks. On the desktop app the backend lives inside the app, so the service runs while the app runs (also hidden in the tray) | `openchamber/packages/web/server/lib/guests/service-lifetime.ts:19-24,41-58,86-138`; `openchamber/packages/web/server/runtime.ts:2996-3004`; `sdk/package/dist/manifest.d.ts:421-431` |
| Read and change this instance's settings | The service is an unsandboxed Node child under the instance's OS user, so it can read and write the settings files | `openchamber/packages/web/server/lib/guests/service.ts:438-480`; `sdk/package/GUEST_SERVICES.md:177-182` |
| OpenChamber notices outside edits | 2.8.1: "changes made to the settings file outside the app apply without a restart, themes included" (PRs #6603 merged 2026-11-24, #6605 merged 2026-11-26). The backend reconciles valid changes and sends the changed keys to connected UIs, which refetch | `openchamber/changelog/2.8.1.md:38`; `openchamber/packages/web/server/lib/server-frame/feature-folder-watches.ts:26-45`; `openchamber/packages/web/server/lib/settings/settings-reconciliation.ts:53-141`; `openchamber/packages/ui/src/hooks/useSettingsFileSync.ts:5-26` |
| Know which settings are portable | The app's registry has 315 settings with a scope each: 180 `profile` (26 per surface), 93 `instance` (3 secret), 42 `device` | `openchamber/packages/web/server/lib/settings/settings-registry.json` (counted 2026-11-27, confirmed by the review) |
| One machine reaches another | A reachable instance answers `POST /api/guests/:id/service/request` for an approved extension, behind its normal `/api` auth | `openchamber/packages/web/server/lib/guests/routes.ts:823-856`; `openchamber/packages/web/server/lib/server-frame/api-auth-gate.ts:38-58` |
| A machine gets a revocable key for another | Pairing v2: one-time link; a Node process can redeem it at `POST /api/client-auth/pairing/redeem` and gets an `oc_client_` bearer, revocable per device | `openchamber/packages/web/server/lib/client-auth/pairing.ts:5-10,241-276`; `openchamber/packages/web/server/lib/client-auth/remote-clients.ts:174-261`; `openchamber/packages/web/server/lib/server-frame/core-routes.ts:953-990` |
| Review screen on desktop and phone | Extension panel with `mobile: true` shows on the phone; a Work Status section runs separately from the panel while the Work Status area is shown | `openchamber/changelog/2.7.1.md:1-6,103-113`; `sdk/package/API.md:274-303`; `openchamber/packages/ui/src/components/chat/work-status/useWorkStatusExtensionSections.ts:10-19` |
| Native and phone notifications (Phase 2) | `POST /api/notifications/emit` takes ordinary API auth, including a paired bearer; 10 per 10 s per emitter; delivery depends on focus, presence and the user's notification settings | `openchamber/packages/web/server/lib/notifications/emit-route.ts:7-21,31-122` |

**Verified absent:** no SDK call for the app's own settings or their change events (`research/notes/extension-platform.md` [3]); no message bus between instances (`research/notes/instances-connectivity.md` §3); no continuous sync upstream. Two open, accepted, unassigned upstream issues are narrower: #6707 one-time copy to a new instance, #3917 backup bundle (checked with `gh` 2026-11-27).

**Not possible safely in v1: instance settings** (agent tool switches, retention, permission defaults and the like). The desktop app's own process rewrites `settings.json` in its own queue without the backend's lock file (`openchamber/packages/electron/main.mjs:654-683`, checked 2026-11-27), so an outside writer cannot avoid lost writes there, and some of those switches also regenerate OpenCode config on change (`settings-reconciliation.ts:16-36,119-123`). They move to Phase 2 behind a race test.

## 3. Goals, non-goals, anti-goals

Goals:

- Per-setting sync of OpenChamber profile settings between 2 to 5 instances on Windows, macOS and Linux.
- Ask before applying an incoming change; apply only the selected ones.
- Per machine and per setting: "keep different here", remembered.
- A first-join flow that makes an instance match the chosen machine in one review.
- Machines may be off for weeks and catch up with the latest values.
- Review and approve from the phone through the instance it is paired to.

Non-goals for the first release:

- Instance settings (section 2). OpenCode config: providers, agents, commands, skills, MCP servers and agent permissions are OpenCode files that OpenChamber's editors write (`research/notes/opencode-config.md` §2); other tools may write them too (on the owner's PC a config manager does, and the server's comes from its own generator). Plugin and code distribution is a separate effort.
- Removing a setting or a per-surface override on the target. An absent value means "default" or "inherit"; the UI may not reset a removed field live (`openchamber/packages/ui/src/lib/settings/registry.ts:706-714`). v1 only assigns explicit values.
- Sessions, chat history, projects, per-project actions and schedules, custom theme files.
- Sync away from home without a private network route to the server.
- VS Code as a member: VS Code loads no extensions (`sdk/package/DOCUMENTATION.md`, "Not here yet").

Anti-goals (failure even if it works):

- Any secret, token, password, key, pairing record or host credential leaving a machine.
- A setting changing on a machine without the owner saying yes (unless he turned on auto-apply for that category).
- Losing a change the owner made in the UI, or corrupting `preferences.json`.
- Asking again about an item after he said "keep different here".
- Applying a value the target cannot use (a model or theme it does not have) without saying so.

## 4. Constraints (facts)

- **Two files per data directory.** `preferences.json` (v1) owns `profile` keys: `{version:1, fields:{key:{updatedAt, value?, surfaces?:{web|desktop|vscode|mobile:{value,updatedAt}}}}}`. An explicit surface slot wins over the base; `updatedAt` is write metadata, not a merge clock. `settings.json` holds `instance` keys and a compatibility copy of base profile values, never surface slots. A key only appears once it has been written; absent means default. (`openchamber/packages/web/server/lib/settings/settings-files.ts:16-32,53-186`)
- **Which view uses which slot.** The desktop app uses the `desktop` slot of whichever instance it shows, a normal browser `web`, the phone apps and mobile browsers `mobile`, VS Code `vscode`. Two phones on one instance share its `mobile` slot. (`openchamber/packages/ui/src/lib/settings/surface.ts:6-18`)
- **Backend writer.** OpenChamber's backend saves and its watcher share the lock file `settings.json.lock` (exclusive create, owner record `{pid,host,at,nonce}`; a dead local pid is reclaimed at once, a foreign or malformed record after 5 min of mtime). Saves take in pending outside edits, check the revision near the rename, and retry up to 5 times. The two files are replaced separately. (`settings-exclusive-save.ts:14-49`; `source-control/file-lock.ts:22-58,80-270`; `settings-runtime.ts:673-732`)
- **Desktop shell writer.** Electron main reads and replaces `settings.json` in its own promise chain without that lock (window geometry, hosts and more). (`openchamber/packages/electron/main.mjs:654-683`)
- **Reconciliation.** A changed, present profile key in `settings.json` that differs from the preference base is promoted to the base and its surface slots are cleared. Edits in `preferences.json` keep slots, except theme keys, which are coupled: a palette edit can clear the base `themeId` or write a same-surface `themeId`. The watcher polls every 1,000 ms beside a folder watch. (`settings-reconciliation.ts:53-125`; `settings-file-state.ts:141-179`)
- **`PUT /api/config/settings`** sanitizes known keys and takes a surface, with no revision precondition and no remove or reset operation. (`openchamber/packages/web/server/lib/opencode/routes.ts:334-343`; `settings-runtime.ts:1084-1146`)
- **Service bridge.** Forwards method, path, query and a string body of at most 64,000 characters inside an 80 KB envelope; responses are capped and time out. The service never sees the caller's cookie, bearer or identity. (`guests/routes.ts:86,104-113,823-855`; `guests/service.ts:628-708`)
- **Auth on the hub.** Direct LAN traffic uses UI auth: a UI session or paired bearer when a UI password is set. With no password and no required client auth, ordinary API calls are let in even with a revoked bearer. (`api-auth-gate.ts:38-58`; `ui-auth/ui-auth.ts:542-559,606-618,832-845`)
- **Service data dir** is `<data-dir>/guest-data/<extension-id>/` (`OPENCHAMBER_SERVICE_DATA_DIR`), so the settings files are two levels up. Normal uninstall deletes it. The host asks for mode 0700 on a new directory; nothing sets a Windows ACL. (`guests/storage.ts:16-21`; `guests/install.ts:96,161,422-432`; `guests/service.ts:438-453`)
- **Phones run no services**; they render the instance's extension UI. (`sdk/package/GUEST_SERVICES.md:128-138`)

## 5. Approaches and choices

### Transport

| Option | Verdict | Why |
|---|---|---|
| **A. Hub on the always-on server**, reached through the service bridge | **Chosen** | On 24/7 and on the LAN; the PC only dials out; one place for shared state; uses OpenChamber's own pairing to pass the server's gate. Cost: no sync while the server is down or unreachable. |
| B. Private Git repo as the store | Later, for away use | Works from anywhere; needs Git credentials everywhere, push races, and encryption because a third party stores it. |
| C. OpenChamber Private Relay | Later, for away use | Reaches a live host only, stores nothing, and has no SDK entry point for a service (unverified). |
| D. Shared folder (Syncthing, WebDAV, S3) | Rejected | Another service just for this, same protocol work as A. |
| E. Instances call each other's settings API | Rejected | A remote PUT changes the target without asking; no offline catch-up; the PC behind NAT is unreachable. |

### Apply path

**Chosen: a narrow `preferences.json` writer, profile keys only.** Under OpenChamber's lock: re-read, compare each approved slot with the value shown in the review, write only those slots into a fresh copy, temp file and rename, release. If a slot changed since the review, nothing is written for it and the review turns into a conflict. `settings.json` is never written in v1. Phase 0: 165/165 catalog keys reached the API within 3 s, 153 showed live in an open page, and no write was lost against normal UI saves (S1, S8).

**Verify after the fact.** The desktop app's own `settings.json` writer does not take the lock, and when it overlaps a save the reconciler restores the stale value from it; Phase 0 reproduced this for the extension's writes and for OpenChamber's own UI saves alike (S1 racing rounds; `openchamber/packages/electron/main.mjs:655-683`, `settings-reconciliation.ts:60-76`). So every apply is read back at 3 s and at 15 s. Only the 15 s read-back decides: if it shows the applied value, the unit is agreed; anything else (a revert, another value, or no read-back at all) marks it "did not stick" in the panel, and the user can apply it again by hand. There is no automatic re-apply: an earlier draft had one, and every variant of it let a late side effect reach the hub unreviewed (`docs/reviews` rounds of Task 4). Nothing observed for a unit while its apply is in flight is ever published as a local edit. Instances without the desktop shell (`serve`) do not have this race.

Rejected for v1: `PUT /api/config/settings` (no compare-before-write, no slot reset; may be an assignment-only adapter later). Raised as an upstream request, not a dependency: a scoped apply API with an expected-value check.

### Shared state

**Chosen: versioned item heads on the hub, not a full event log** (review C2). The hub keeps, per item, the latest value, a revision from one global counter, its origin and time, plus an idempotency table. A pull returns every item with a revision above the member's cursor, in pages that fit the bridge limit. A machine that was off for weeks gets the latest value of each changed item, which is what the inbox shows anyway; intermediate values are not kept.

### Merge model

**Per-item three-way comparison** (agreed base, current shared head, current local value) with the hub as the only coordinator. Same idea as VS Code Settings Sync (`research/notes/sync-prior-art.md`); the remembered per-machine "keep different" is new. List settings that are sets (favorite and hidden models, favorite agents, collapsed providers) merge by set: additions and removals on both sides combine into one proposal instead of a conflict.

### Authority

- **Trust boundary:** whoever can use an instance's OpenChamber can use its sync panel, like every other extension. Such a user could change the settings directly anyway. This includes every member holding a bearer for the hub: through the bridge it can do what the hub's panel does (create invites, revoke machines). Accepted: those are the owner's own devices, and the bridge passes no caller identity to tell them apart.
- **Member routes** (push, pull, machine list) need the member's id and token in the request body, because the bridge forwards no headers. Join needs a valid invite code instead.
- **Joining** needs two things the owner copies by hand once per machine: an OpenChamber pairing link from the server (Settings → Remote Instances → Add a device), to pass its gate, and a **sync invite code** from the hub's panel (single use, 10 minutes). The invite code is the authority to join; holding an OpenChamber bearer alone is not enough. A service cannot mint pairing links itself (review A, S4 row).
- **Member token:** on join the hub issues a random 32-byte token, stores only its hash, and requires it on every push and pull. Revoking a machine refuses its token at once. This replaces the caller identity the bridge drops, without a key-signing scheme.
- The OpenChamber bearer each member holds for the server is a full client credential, the same power as a paired phone. Bearers and member tokens live in a `secrets/` folder inside the member's service data dir. Before the first secret is written, the folder gets an owner-only ACL on Windows (inheritance removed, full control for the current user's SID only, inherited by new files, checked afterwards; the service refuses to store secrets if the check fails) and mode 0700 elsewhere, files 0600; Phase 0 showed files otherwise inherit their folder's access (S7). The service refuses to store secrets on a WSL `/mnt` drive, where modes are not kept (0777 observed). Tokens never appear in `/status`, `/state`, logs or history.

## 6. Design

### 6.1 Pieces

One extension package, `openchamber-sync`, installed on every instance. Same code everywhere; one instance also takes the hub role.

- **Service** (`runtime: "host"`, `keepRunning: true`). On every instance it runs the **member**. On the hub instance it also runs the **hub**, with its own store, separate from that instance's member state; the local member talks to it in-process.
- **Panel** "Settings Sync" (`mobile: true`): Incoming, Differences, Machines, What syncs, History.
- **Work Status section**: "3 changes from PC waiting", with the count.
- **Notifications** (Phase 2): the member posts to its own instance's emit route if it holds a bearer for it.

### 6.2 What syncs

The unit is an **item**: a profile key, or a profile key at one surface slot for the 26 per-surface keys (`darkThemeId`, `darkThemeId@desktop`, `darkThemeId@mobile`). Slots sync to the same slot: the PC's `@desktop` goes to the server's `@desktop`, which is what the PC app shows when it views the server. Some items travel as a **group** that is reviewed and applied together.

Admission is by a literal catalog shipped in the extension, checked at build time against the vendor registry (every catalog key must exist with scope `profile`; every registry profile key must be in the catalog or in Never). The classification below is the designer's call from key names and registry scope; Phase 0 wrote all 165 keys and recorded how each one lands (`research/notes/phase0-results.md`, S8).

Groups that are reviewed, applied and compared as one unit: the four theme keys per slot (a palette write rewrites `themeId`, S1 themes); `chatRenderMode`+`activityRenderMode`; `workStatusHiddenSections`+`workStatusHiddenSectionsExplicit`; `workStatusSectionOrder`+`workStatusSectionOrderExplicit`; and the default-model groups below. After a group lands, the member re-reads the whole group once the reconciler settled and takes that as its new local state, so reconciler side effects are never seen as local edits.

Reload-only keys (S8) carry "takes effect after a reload" in the review: `gitmojiEnabled`, `defaultFileViewerPreview`, `autoCreateWorktree`, the `defaultModel` and `chatsDefaultModel` groups, `zenModel`.

| Category | Default | Keys |
|---|---|---|
| Theme (group per slot) | on | `useSystemTheme`, `lightThemeId`, `darkThemeId`, `themeId`; blocked when the target lacks the theme (S10) |
| Look | on | per surface: `fontSize`, `chatFontSize`, `terminalFontSize`, `editorFontSize`, `padding`, `cornerRadius`, `chatWidth`, `wideChatLayoutEnabled`, `streamingAutoFollowEnabled`, `stickyUserHeader`, `promptNavigatorEnabled`; base: `uiFont`, `monoFont`, `uiFontWeight`, `layoutAnimations`, `locale`, `timeFormatPreference`, `weekStartPreference` |
| Sidebar | on | per surface: `sidebarViewMode`, `sidebarListSessionGrouping`, `sidebarGrouping`, `sidebarKeepWorkInPlace`, `sidebarKeepPinnedInPlace`, `sidebarShowChatsSection`, `sidebarShowWorkSection`, `sidebarShowPinnedSection`, `sidebarDetailedZoneRows`, `sidebarShowSubagentSessions`, `sidebarHiddenSections`; base: `sidebarProjectDisplayMode`, `sessionWorkIncludesPinned`, `sidebarSessionBatchSize`, `sidebarProjectSortOrder`, `sidebarWorktreeNameByBranch` |
| Chat display | on | `showReasoningTraces`, `collapsibleThinkingBlocks`, `expandReasoningWhileStreaming`, `showTextJustificationActivity`, `chatRenderMode`, `activityRenderMode`, `mermaidRenderingMode`, `userMessageRenderingMode`, `collapsibleUserMessages`, `showSplitAssistantMessageActions`, `showToolFileIcons`, `codeBlockLineWrap`, `tableCellWrap`, `copyMessagesAsPlainText`, `keepEarlierReplies`, `showTurnChangedFiles`, `toolJsonViewMode` |
| Files, Git, terminal | on | `diffLayoutPreference`, `diffWrapLines`, `diffHideWhitespace`, `referencePreviewNewestFirst`, `referencePreviewCollapseDescription`, `gitChangesViewMode`, `gitmojiEnabled`, `defaultFileViewerPreview`, `directoryShowHidden`, `filesViewShowGitignored`, `fileEditorKeymap`, `fileEditorVimMappings`, `autoSaveEnabled`, `fileEditorWrapLines`, `confirmFileTreeMove`, `fileTreeSide`, `openLinksInBrowserPanel`, `terminalCloseOnExit`, `terminalOpenOnProjectAction` |
| Composer and sessions | on | `autoCreateWorktree`, `sessionTabsEnabled`, `sessionTabsPerWorkspace`, `allowPromptingSubagentSessions`, `inputSpellcheckEnabled`, `enterToSend`, `mobileReturnKeySends`, `largeTextPasteBehavior`, `documentAttachBehavior`, `savePastedImagesAsFiles`, `followUpBehavior`, `inputHistoryScope`, `inputHistoryLimit`, `draftStartersVisible`, `sessionRecapEnabled`, `sessionSuggestionEnabled`, `sessionWorkEnabled`, `sessionReviewOfferEnabled`, `sessionGoalEnabled`, `sessionGoalChecker`, `sessionGoalMaxAutoTurns`, `sessionGoalDefaultBudgetEnabled`, `sessionGoalDefaultBudget`, `sessionCostAlertsEnabled`, `sessionCostWarnThreshold`, `sessionCostCriticalThreshold`, `summarizeLastMessage`, `summaryThreshold`, `summaryLength`, `maxLastMessageLength`, `showDeletionDialog`, `openTrackerLinksOnBoard`, `dictationEnabled`, `dictationAutoSend`, `sttLanguage`, `sttCorrectTranscript`, `responseStyleEnabled`, `responseStylePreset` |
| Notifications | on | `nativeNotificationsEnabled`, `notificationMode`, `notifyOnSubtasks`, `notifyOnCompletion`, `notifyOnPullRequests`, `notifyOnError`, `notifyOnQuestion`, `showOpenCodeUpdateNotifications` |
| Models and usage | on | sets: `favoriteModels`, `hiddenModels`, `favoriteAgents`, `collapsedModelProviders`; values: `customProviderIcons`, `providerOrder`, `reportUsage`, `usageDisplayMode`, `usageDropdownProviders`, `usageSelectedModels`, `usageCollapsedFamilies`, `usageExpandedFamilies`, `usageModelGroups` |
| Default models (groups) | on; availability check needs this machine's self link (6.5), else the review warns "cannot check" | `defaultModel`+`defaultVariant`+`defaultAgent`; `chatsDefaultModel`+`chatsDefaultVariant`+`chatsDefaultAgent`; `smallModelUseDefault`+`smallModelOverride`+`smallModelVariant`; `walkthroughModelOverride`+`walkthroughModelVariant`; `fallbackModel`+`fallbackVariant`; `zenModel`; `accountSwitchProviders`. Blocked when the target lacks the model or agent |
| Personal text | opt-in per item | `responseStyleCustomInstructions`, `globalBehaviorPrompt`, `notificationTemplates`, `sttPrompt`, `selectionApprovalText`, `draftStarters`, `shortcutOverrides`, `customUiFont`, `customMonoFont` |
| Layout lists | opt-in | `sidebarSections`, `sidebarPageOrder`, `sidebarHiddenPages`, `workStatusPanelEnabled`, `workStatusSectionOrder`, `workStatusSectionOrderExplicit`, `workStatusHiddenSections`, `workStatusHiddenSectionsExplicit` |
| Never | | `themeVariant` (derived); `liveBrowserTabLimit`, `agentBrowserSharesLogins` (desktop machine policy); `recentModels`, `lastSelectedModel`, `recentAgents`, `recentEfforts`, `lastUsedEfforts`, `draftStartersCraftGoalAdded`, `draftStartersScheduleTaskAdded`, `enterToSendConfigured` (usage and onboarding state); `customProviderLogos` (file-backed); `sidebarPinLists` (local ids); `messageStreamTransport` (network-specific); `queueModeEnabled` (legacy); every `instance` and `device` key; every other file |

Values are checked by type and size before publishing and again before applying. Unknown items from a newer peer are kept in a "not supported here" list, never applied, never dropped.

**Units.** What the rules below call an item is a **unit**: a single item, or one group at one slot (`theme`, `theme@web`, `defaultModel`). A unit's value is an object of its keys' explicit values at that slot (absent keys left out), so one shape covers single keys and groups. Pushes, heads, reviews, applies and read-backs work per unit; a group is never split. In the theme unit, `themeId` is written with the others but not compared: the reconciler owns it after a palette write (S1 themes).

**Values** are checked against a per-key schema in the catalog (type, allowed values or range, element shape for lists such as `favoriteModels` items `{providerID, modelID}`, at most 32 KB per unit), taken from OpenChamber's own parsers (`openchamber/packages/ui/src/lib/settings/registry.ts`, `settings-normalization-runtime.ts:450-470`). Checked before publishing, at the hub, and before writing. Set-valued keys compare as sets of canonical JSON elements; other lists keep their order.

### 6.3 Data

Hub store (hub's service data dir): one file `hub.json`, replaced atomically on every change, so a head, its revision and its retry receipt are always saved together.

- **Group**: group id, epoch (random id, new if the store is ever recreated).
- **Machines**: id, name, platform, token hash, joined, last seen, revoked.
- **Heads**: per unit `{rev, value, origin, at}`; one global counter.
- **Receipts**: `(machine, changeId)` to the unit, value hash and result, for safe retries.
- **Invites**: code hash, expiry, used.

Member state (its own service data dir):

- **Stage**: `unjoined`, `awaitingSeed`, `firstReview`, `active`. Local edits are published only in `active`.
- **Link**: hub address, group id, epoch, machine id. Secrets (OpenChamber bearer for the hub, member token) live in a separate secrets file (section 5, Authority). On the hub instance: in-process link.
- **Self link** (optional): an OpenChamber bearer for this machine's own instance, in the secrets file, used to read its models, providers and agents (OpenCode v2 `GET /api/model`, `/api/provider`, `/api/agent`; the service's `opencode` role cannot, S9).
- **Apply attempt** per unit: attempt number, value written, pre-apply value, write time, final check time; it lasts until its 15 s read-back arrives and at least 60 s after the write (section 5), saved so a restart resumes the checks.
- **Cursor**: highest hub `rev` received.
- **Head**: per unit, the latest shared `{rev, value, origin}` seen, kept even when no prompt is shown.
- **Base**: per unit, the `{rev, value}` this machine last agreed with.
- **Policy**: per unit `follow` (default) or `keepLocal`; per category on or off (auto-apply in Phase 2); per unit opt-in for the Personal text category.
- **Inbox**: per unit at most one open entry `{rev, value, origin, status}`; status `pending`, `notNow`, `conflict`, `blocked`, `unsupported`, `didNotStick`; a `blocked` entry may also be `unknown` (no self link to check).
- **Outbox**: `{changeId, item, value, parentRev}` not yet accepted.
- **Snapshot**: last seen local values, to detect local edits.
- **History**: decisions with time.

Write order: one `member.json`, replaced atomically, holds all of the above except secrets and history, so cursor, inbox and base move together; the outbox is saved before sending; on start, compare the files with the snapshot before any pull or push. The first push of a unit with no head uses `parentRev = 0`. History keeps the last 1,000 decisions (a product choice; it is a log, not state).

### 6.4 Rules

Three values per item: **base** (last agreed shared), **head** (latest shared seen), **local** (on this machine now).

**Local edit seen** (local differs from the snapshot):

- While this member's apply attempt for the unit lasts: not an edit, whatever the value. It only updates the snapshot; the 15 s read-back decides the outcome (section 5).
- `follow`: queue in the outbox with `parentRev = base.rev`, push.
- `keepLocal`: nothing leaves the machine.

**Push result at the hub**, one transaction:

- Same `changeId` seen before: return the stored result; same id with a different value is an error.
- Head equals `parentRev`: accept, new rev; the member sets base to `{rev, value}`.
- Head moved: stale; the member opens a **conflict** showing local and head.

**Pull**: items with rev above the cursor, not from this machine.

| On this machine | Result |
|---|---|
| Local equals head | Base moves to head, no prompt |
| `keepLocal` | No prompt; Differences shows the new shared value |
| Unsupported item or blocked value (model or theme missing here) | Inbox `unsupported` or `blocked`, with the reason |
| Category auto-apply and no unsent local edit | Apply, log in History |
| Unsent local edit for the item | Conflict |
| Otherwise | Inbox `pending` (replaces any older open entry for the item) |

**Decisions**, per item or for a selection:

- **Apply**: write head's value through the apply path; base moves to head.
- **Not now**: leaves base; asks again when head moves. A later local edit pushes against the old base, is stale, and becomes a conflict.
- **Keep different here**: policy `keepLocal`; no more prompts for the item on this machine.
- **Share mine**: push local with `parentRev = head.rev` shown in the review; if head moved meanwhile, re-review.
- **Follow again** (from Differences): policy `follow`; shows head as a pending item. Nothing is applied or published by this step alone. Differences offers only Follow again and Share mine; applying always goes through a review.

Every decision carries the head revision and the local value the screen showed; if either changed before the click, the unit goes back to review.

Sets: when both sides changed a set-valued key since base, the proposal is base plus both sides' additions minus both sides' removals, and it still needs approval.

Equal values on both sides always resolve silently. Turning a category off stops publishing and applying it; open inbox entries stay hidden; turning it back on compares local with head and reviews the differences.

### 6.5 First setup

1. **Hub.** On the server, the panel creates the group (empty heads, new epoch). The server's own member joins in-process, with nothing published yet.
2. **Join.** For each other machine: copy an OpenChamber pairing link from the server's Remote Instances and a sync invite code from the server's panel; paste both into that machine's panel. The member redeems the link (trying its direct addresses in order; a relay-only link is refused with a message, since v1 needs a direct route), then joins with the code and gets its member token.
3. **Seed.** The owner picks one machine as the starting point (normally the PC). Its panel shows its explicit values per enabled category and publishes them after one confirmation. Nothing else is published until a machine finished its first review.
4. **First review** on every other machine: each item where it differs from the shared values, with take shared / keep mine here / share mine, and bulk buttons. The server taking all shared values is the owner's "make the server look like my PC".

Optional on each machine: a pairing link from its own Remote Instances gives the member a self link, so the review can check whether a synced model, provider or agent exists there before applying it.

Absent values are not proposals: when the seed machine uses a default the target has changed, the item shows as "uses default on PC" in Differences only (no removal in v1).

The review shows, per item, which view it affects: "desktop app", "phone", "browser", or "every view without its own value" for a base value.

### 6.6 Failure handling

- **Hub down or unreachable** (away from home): members keep working, queue pushes, retry with backoff.
- **Lost response:** retries carry the same `changeId`; the hub answers from its applied-changes table.
- **Hub store lost** (uninstall, new server): new group and epoch. Every hub answer, refusals included, carries group id and epoch, and an unknown machine gets "not a member of group X", so a member tells "revoked" from "hub recreated". On a changed epoch the member stops all sync work, keeps its bases, and offers "join the new group"; any member can seed again from its base values.
- **Version drift:** every request carries protocol and catalog versions; the hub refuses another protocol version with a clear message; units from a newer catalog are kept as `unsupported`. An instance whose `preferences.json` is missing, malformed or not version 1, or whose read-back after apply fails, switches to review-only and says so in the Work Status line; a missing file is left for OpenChamber to create (it seeds it from `settings.json`, `settings-runtime.ts:577-594`).
- **Remove a machine:** revoke it in Machines (token refused at once); the panel then tells the owner to also remove that device in the hub's Remote Instances, since an extension cannot revoke OpenChamber pairings.

### 6.7 Platforms

- Windows, macOS, Linux desktop: the service runs under the app as Node (`ELECTRON_RUN_AS_NODE=1`), only while the app runs.
- Server: `openchamber serve`; hub role.
- Phone: no service. It shows the panel of the instance it is paired to and can decide that instance's inbox. What the phone looks like is that instance's `@mobile` and base items.
- VS Code: not a member.

### 6.8 Packaging

- Built like the upstream extensions: TypeScript sources, a build script, built `.js` and the generated built-in theme list committed, because a Git install needs them and no OpenChamber build compiles on install (`sdk/package/API.md:18-25`). These are the only generated files in the repo.
- Installed by Git URL so OpenChamber offers updates when the package version rises (`guests/updates.ts:111-140`). Manifest floor `engines.openchamber >= 2.8.1`.
- No runtime dependencies in the service.

## 7. Phases

| Phase | Content | Done when |
|---|---|---|
| 0. Spike (throwaway) | The checks in section 9, on scratch instances with scratch data dirs | Done 2026-11-27 on `serve`; desktop-app checks open |
| 1. Core | Hub and member, catalog above, push and pull, set merge, review panel (Apply, Not now, Keep different here, Share mine, Follow again), conflicts, first setup, Work Status line, History, read-back and revert rule, groups, model and theme availability checks, review-only fallback, token file ACL | PC and server stay in step in scratch tests, including one desktop-app run in an isolated Windows guest; then, with the owner's go, on the live PC and server |
| 2. Comfort | Native and phone notifications, auto-apply per category, overview of each machine's value per item (allowlisted, enabled items only), instance settings once the desktop writer race is fixed upstream, custom theme files | Owner sees changes without opening the panel |
| 3. Wider, each opt-in | Agent memory and global magic prompts; per-project settings mapped by Git remote; sync away from home (relay or encrypted Git) | Decided one by one |

## 8. Risks

- **Internal file format can change** with any canary (the server updates nightly). Mitigation: read-back after every apply, review-only fallback, Work Status warning.
- **Desktop shell race** (reproduced in Phase 0): the desktop app's unlocked `settings.json` writer can revert any settings save that it overlaps, OpenChamber's own included. It fires on window move, resize, maximize, hide to tray and splash-colour updates (`main.mjs:2454-2470,4470-4483`), so a theme apply is the likeliest overlap. Mitigation: read-back at 3 s and 15 s, "did not stick" in the panel with a manual Apply again, nothing observed during an apply published. Real fix is upstream (writer takes the lock).
- **Nightly canary updates restart the server** and interrupt a push; the retry is idempotent.
- **Each member holds a full OpenChamber bearer for the server**; same trust as a paired phone; revocable.
- **Hub down or away from home**: no sync until it is reachable.
- **Upstream #6707** may ship a one-time copy; continuous sync stays distinct.

## 9. Phase 0 checks

Run 2026-11-27 on scratch `openchamber serve` instances (Windows and WSL Linux); results in `research/notes/phase0-results.md`. S1 pass in normal use and fail under the desktop race (handled in section 5); S2, S3, S5, S6, S8, S9, S10 pass; S4 partial; S7 led to the token ACL rule. Open: S2 and S4 under the packaged desktop app. It cannot run safely on the owner's account even with scratch folders, because it re-registers the Windows login item and `openchamber://` handler of the installed app (`research/notes/phase0-prep.md` §1), so they run in Windows Sandbox or a Windows VM during Phase 1.

| # | Question | Pass |
|---|---|---|
| S1 | The narrow `preferences.json` writer (lock, compare under lock, temp and rename) against a running backend and an open UI: value adopted live; other slots kept; theme group behavior; interleaved with UI saves and desktop-shell writes (window resizes) | Adopted within 3 s; no lost write in 50 interleaved rounds per writer; behavior per theme key recorded |
| S2 | `keepRunning` service starts with the backend, no panel; data dir found from `OPENCHAMBER_SERVICE_DATA_DIR`; restarts after a kill | Seen on Windows desktop and Linux serve |
| S3 | A service redeems a pairing link headless and calls another instance's bridge: no token, valid token, revoked token, with no cookies, directly and through a reverse proxy like the server's | Valid passes; missing and revoked refused on a password-protected instance |
| S4 | Notification path (Phase 2): bearer for the own instance; desktop alert with app focused and unfocused; phone push; disabled notifications | Recorded per case |
| S5 | Work Status section shows the count while the panel is closed | Visible |
| S6 | Panel with `mobile: true` works in a mobile-surface browser against the scratch instance | Review and apply work |
| S7 | `fs.watch` on the data dir on Windows; token file permissions on Windows | Works; permissions recorded |
| S8 | Per catalog item: adopted live, needs reload, or ignored after the writer runs; what removing a value does | List recorded |
| S9 | The service can list the target's available models and agents (for example through `provides: ["opencode"]`) | List obtained, or the default-model groups become opt-in |
| S10 | The service can tell whether a theme id exists on the target (built-in or `themes/<id>.json`) | Check works, or the theme group carries a warning instead |

## 10. Calls made by the designer

- Hub on the server; item heads, not a full log.
- Profile settings only in v1; no writes to `settings.json`; no removals.
- Ask before applying by default; auto-apply per category in Phase 2.
- "Keep different here" stops prompts for that item on that machine; "Not now" asks again on the next change.
- An edit to a `keepLocal` item stays on that machine unless the owner presses "Share mine".
- Join needs a sync invite code besides the OpenChamber pairing link; member tokens, no key signing.
- No end-to-end encryption in v1: the hub reads the values anyway, the payload holds no secrets, and the path is the owner's LAN with TLS. Needed once a third party stores the data.
- OpenCode config out of v1.
- After Phase 0: verify every apply, no automatic re-apply (manual "Apply again"); only genuine local edits and Share mine ever publish; theme and sibling keys as groups; model checks through an optional self link; owner-only token files.

## 11. Left to the builder

Polling interval and backoff values, file layout inside the service data dirs, panel layout within the SDK UI kit, page size for pulls, test layout.

## 12. Review disposition

Taken from `docs/reviews/2026-11-27-design-review.md`: lock and watcher facts corrected; desktop shell writer recorded and `settings.json` writes dropped from v1; compare under the lock and read-back; explicit state rules (base, head, local); idempotency, epoch and write order; first setup with one chosen seed and no removal; surfaces shown per view; version and unknown-item handling; literal catalog with build-time check; model and theme checks in Phase 1; separate invite authority; item heads instead of a full log; notifications out of Phase 1.

Not taken: a separate sidecar or proxy route for sync-only credentials (a paired bearer is already the owner's own device trust, and the invite code plus member token gate the sync protocol); "only a few flags" for v1 (the catalog is wide but limited to profile keys, assignments only, each reviewed per item).
