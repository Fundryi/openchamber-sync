# Research brief (shared by every research task)

## The project

This repository scopes an OpenChamber add-on (an OpenChamber extension, or whatever the platform allows) that syncs OpenChamber settings between instances:

- a Windows desktop PC running the OpenChamber desktop app,
- an always-on Linux server running `openchamber serve`,
- maybe macOS or Linux desktops later,
- phones, which are clients of an instance.

Wanted behavior: a setting changed on one machine shows up on the others as "machine X changed these settings, apply?". The user can apply only some of them. A declined change is remembered as "this setting is different here on purpose". With four machines, most settings stay identical and a few stay per machine.

This phase is research only. You write a notes file. You build nothing.

## Facts already verified (2026-11-27)

- PC: OpenChamber desktop (Electron) 2.8.2 canary, installed at `%LOCALAPPDATA%\Programs\@openchamberelectron\`. Config dir `~/.config/openchamber/`.
- `settings.json` there has 123 top-level keys. It mixes portable preferences (themes, favorite models, notification flags), machine values (homeDirectory, desktopLocalPort, desktopWindowState, opencodeBinary, terminalShell, projects with paths) and secrets (desktopUiPassword, desktopLocalClientToken, managedRemoteTunnelPresetTokens).
- `preferences.json` has the shape `{version: 1, fields: {<key>: {updatedAt, value, surfaces?: {desktop: {value, updatedAt}, vscode: {...}}}}}` for 69 keys. Many keys also appear in `settings.json`.
- Installed extensions live in `...\openchamber\extensions\<name>\`, registered in `extensions.json` (paths, sources zip/git, capabilityGrants, capabilityScopes, storageIds). An extension's `package.json` has an `openchamber` block: `apiVersion: 1`, `engines`, `contributes` (seen: `panel`, `statusSection`, `service` with `runtime: "host"` and `permissions.exec`, `fileEditors`).
- Latest release v2.8.1 (2026-11-26). npm `@openchamber/sdk`: latest 2.8.1, canary 2.8.2-canary.20261127.33.
- Server: OpenChamber canary from npm `@openchamber/web`, `openchamber serve` on Node 26 on a Linux container, behind a reverse proxy on a LAN hostname. The PC app connects to it through Settings, Remote Instances (a paired device link, one token per device). Phone apps (Android canary APK, iOS TestFlight) pair by QR code and use the OpenChamber Private Relay away from home. Docs site: `https://docs.openchamber.dev`.

## Local sources (read-only)

Base: `research/vendor/` (not committed; `research/README.md` fetches it)

- `openchamber\`: main repo, shallow clone of `main` at f613498 (2026-11-27). Packages: `docs`, `electron`, `extensions`, `mobile`, `sdk`, `ui`, `vscode`, `web`. Also `changelog\` and `docs\` at the root.
- `openchamber-relay\`: self-hostable Private Relay (Cloudflare Worker and Durable Object).
- `openchamber-resource-monitor\`, `openchamber-extension-docker\`: working extensions with a host service.
- `sdk\package\`: the extracted `@openchamber/sdk` 2.8.1 tarball, with large markdown guides and `.d.ts` files.

## Rules

- No guessing. Every claim carries evidence: a path with line numbers relative to the vendor base (for example `openchamber/packages/web/server/index.js:120-140`) or a URL. Say whether code does it or docs say it. What you could not verify goes under "Unverified / open" with what you tried.
- Read-only. Never start OpenChamber. Never write to `~/.config/openchamber`, `~/.config/opencode` or any app config. In the vendor clones only `git log`, `git show` and `git fetch` are allowed.
- You may read the live config files for structure. Never copy secret values (passwords, tokens, keys, JWT secret, relay identity, pairing data, API keys) into notes; write `<secret>`.
- No network writes, no logins, no issue comments.
- Web: WebSearch and WebFetch first. If a page is blocked, use Code Mode `tools.firecrawl.*` through the execute tool, then the `webget` skill, then the `browse` MCP. GitHub: the `gh` CLI is logged in; use it read-only (`gh search issues`, `gh issue view`, `gh api`, `gh pr list`). Code search: `rg` in the vendor clones.
- English only. Plain Markdown. No code comments in any snippet you write.

## Output

Write your notes file at the path your task names, in this structure:

1. Summary: at most 10 lines, the direct answers.
2. Findings: by question, each with evidence.
3. Implications for a settings-sync add-on: facts only, each labeled as your inference.
4. Unverified / open: what you could not confirm and what you tried.

Then reply with a summary of at most 10 lines and the file path.
