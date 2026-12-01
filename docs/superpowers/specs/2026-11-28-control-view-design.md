# Settings Sync, version 1: control view

Status: approved by the owner 2026-11-27 ("Yes, build this"). API facts that refine this design: `research/notes/control-view-facts.md`. Replaces the hub model of `2026-11-27-settings-sync-design.md` sections 5 and 6. Sections 2 to 4 of that document (feasibility, goals, constraints) and its catalog (section 6.2) still hold.

## What the owner asked for

Machines linked together; one is the parent and the others follow it; you see each machine's settings and the differences; you choose what gets applied where, by category or single setting; nothing changes without a click. Simple by default, with the option to be more specific.

## Model

- The extension runs on the machine where you open its panel (the **control machine**). Only that machine needs it. Install it on more machines to get the same view there too; each install keeps its own choices.
- **Machines:** every machine, this one included, is added once by pasting its device link (that machine's Settings → Remote Instances → Add a device). The extension cannot use the desktop app's own Remote Instances connections: the SDK exposes neither the list nor its keys (`research/vendor/sdk/package/`, no such API). Each added machine is a column.
- **Reading:** every machine through its own settings API, `GET /api/config/settings?surface=<view>` with that machine's device bearer (`research/vendor/openchamber/packages/web/server/lib/opencode/routes.ts:155-163`), for the views a per-view setting has (`desktop`, `web`, `mobile`) and once without a view for the others. Every 30 s while the service runs.
- **Rows:** the catalog's units (`src/shared/catalog.ts`): a setting or a setting group (theme, default model, ...) at one view. Values compared with `unitEquals` (keys with `compare: false` ignored).
- **Parent:** one machine chosen in the panel; changeable any time.
- **Follow choices per machine:** each category on or off (defaults from the catalog: Personal text and Layout lists off), and per row "keep different here".
- **Differences:** a row where a following machine's value differs from the parent's, in a category it follows, not marked keep different. A machine that cannot be reached shows as offline; its differences are not computed.
- **Apply:** copy the parent's value of chosen rows to chosen machines (one machine or all) with `PUT /api/config/settings` (with `?surface=<view>` for a per-view row), only catalog keys, after checking that the value shown is still current on both sides (hash of the shown value; otherwise the row comes back as changed). Read back after 3 s and 15 s; a value that did not hold shows "did not stick" with Apply again.
- **Take into parent:** the same, from a following machine to the parent.
- **Availability:** before applying a model, agent or theme, check it exists on the target through the target's own API (`/api/model`, `/api/provider`, `/api/agent`, the theme list); missing gives "blocked" with the reason.
- **New changes:** each difference remembers when it first appeared and which side changed (the parent or the follower). The panel lists newest first; the Work Status line says "N differences, M new".
- **Never synced, never read:** everything outside the catalog. Device bearers stored owner-only (`src/service/secure-file.ts`), never shown, logged or sent anywhere but their own machine.

## What goes

The hub, the sync rules reducer, the member store's sync state, credential generations, invites, push and pull, the scratch end-to-end steps for the hub. Kept: catalog and schemas, value checks, pairing, secure secret storage, availability checks (adapted to remote targets), panel building blocks, the scratch harness.

## Finish line

1. Service and panel built and reviewed once (Codex) with the stop rule: only data loss, secret or private-data leaks, or a setting written without the user's click block; the rest goes to `docs/known-issues.md`.
2. One end-to-end run on scratch instances: control machine plus two others; add machines, pick parent, see differences, apply one row to one machine, apply a category to all, keep different, take into parent, offline machine.
3. Installed on a real machine.
