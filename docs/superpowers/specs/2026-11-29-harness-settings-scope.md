# Harness settings sync: scope (not built)

Status: scoping only (2026-11-29). Nothing of this is built. Facts with evidence: `research/notes/harness-config-facts.md` (cited as HC) and `research/notes/harness-sync-openchamber-facts.md` (cited as OF).

## Question

Can Settings Sync also copy the general configuration of the coding harnesses (OpenCode, Claude Code, Codex) between machines, safely and without secrets?

## Short answer

Yes, as part of the control view, but only setting by setting from a fixed list, never whole files. Credentials, trust decisions, machine paths and executable commands stay on each machine. A setting that another tool owns on a machine (a provider manager such as CC Switch, or a config generator) is shown there but not written.

## What makes it possible

- The extension service runs with the file rights of the account that runs OpenChamber, so each machine's own copy can read and write that machine's harness files (OF §1). The approval screen already warns about full user access.
- Takes effect: OpenCode V2 reloads its config live; Claude Code applies most `settings.json` changes live; Codex reads its config when a new session starts (HC tables, reload column).
- OpenChamber has no editor for Claude Code or Codex config, and its OpenCode config API can return resolved secrets, so the extension edits the files itself (OF §2).

## What makes it risky

1. **Secrets inside ordinary config.** All three harnesses accept keys, tokens, headers and credential commands in the same files as preferences (HC). A denylist of key names cannot guarantee "no secrets", so only an allowlist works.
2. **Machine-specific values.** Absolute paths, shell commands (hooks, status line, `notify`, MCP `command`), sandbox modes and per-project trust differ per OS and machine (HC).
3. **Other writers.** CC Switch patches provider fields (`model`, provider blocks, auth `env`) and its managed MCP entries, and overwrites manual edits to them on the next switch (HC, CC Switch section). A config generator on a server is the same kind of owner.
4. **Format.** JSONC comments and TOML comments and layout must survive an edit of one key.
5. **Different accounts and homes** per machine (OF §1).

## Proposed model

Same panel and copy flow as today (parent, differences, "Copy A → B", nothing without a click), with a new "Harness settings" section per harness found on a machine.

Every unit gets one of three kinds:

| Kind | Meaning | Examples |
|---|---|---|
| Copy | Plain preferences, copied with one click | Claude Code appearance and behavior options; Codex reasoning effort, summary, personality, service tier, TUI options; OpenCode compaction and default agent |
| Review | Security-relevant or long text: copied one at a time after a before/after view | Permission rules without paths; approval and sandbox mode; enabled plugin IDs and remote marketplaces; inline agent or command definitions; global instruction files (`CLAUDE.md`, `AGENTS.md`) |
| Local only | Never read off the machine, never shown, never written | Credentials and auth files, `env`, providers, MCP servers, project trust, hooks, status line, `notify`, shell, anything with a path, `~/.claude.json`, CC Switch data |

- **Reading:** each machine's copy parses its own files and sends only the allowlisted keys. Local-only keys never leave the machine, not even to the managing machine.
- **Owned elsewhere:** when a machine's provider manager or generator owns a unit there, the cell says "Managed by <tool> on <machine>" and offers no copy.
- **Writing:** an edit of just that key that keeps comments and layout, a re-read check right before the write (stale otherwise), and an owner-only backup of the previous file kept on that machine only.
- **Result line:** "takes effect now" or "takes effect in the next session", per harness.
- **Not in this scope:** skill folders, agent and command folders, plugin code (a skill manager and the separate GitHub-based plugin sync own those), MCP servers, providers.

## Phases

1. **Compare only:** harness sections side by side, differences, no writes.
2. **Copy plain preferences.**
3. **Review items:** permission rules, plugin and marketplace lists, instruction files with a before/after view.

## Decisions (owner, 2026-11-29)

- **First version: compare only.** Harness sections side by side with differences; no writes to harness files.
- **Harnesses: all three** (Claude Code, Codex, OpenCode).
- **Global instruction files included** (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, the OpenCode global `AGENTS.md`), shown with a before/after view between machines. Copying them waits for a later phase.
- Consequence to handle in the build: for the before/after view, the text of these files travels to the managing machine. Lines that look like secrets are masked on the machine they come from before anything is sent.
- Build start waits for the owner's go.

## Open before building

- The exact key list per harness, each key with evidence of type and meaning (built from HC and the official schemas).
- A JSONC and a TOML editor that keep comments; library choice not verified yet.
- How to detect "owned by another tool" on a machine (CC Switch's live state; a generator marker).
