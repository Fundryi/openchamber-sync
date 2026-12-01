# OpenChamber Settings Sync

An [OpenChamber](https://github.com/openchamber/openchamber) extension that shows the OpenChamber settings of all your own machines side by side. You pick one machine as the parent. The panel shows where the others differ from it, and copies a setting from one machine to another when you click. Nothing changes on its own.

Requires OpenChamber 2.8.1 or newer.

## Install

1. In OpenChamber, open Settings → Extensions → Add.
2. Paste `https://github.com/Fundryi/openchamber-sync` and add it.
3. Approve the local service when OpenChamber asks. Settings Sync needs it.
4. Open Settings Sync: the icon with two circling arrows on the right edge of the window.

**Updating:** Settings → Extensions shows Update when a new version is out.

**Your other machines:** add them in Settings → Remote Instances; they show up in Settings Sync on their own. Then press **Install Settings Sync there** on each one. Settings Sync installs itself there from GitHub. If that machine cannot reach GitHub, it gets a copy of this machine's files instead, and the panel tells you.

### Install with an AI agent

Give an agent on the machine these steps:

1. Open OpenChamber on this machine.
2. Go to Settings → Extensions → Add.
3. Add the extension from `https://github.com/Fundryi/openchamber-sync`.
4. When OpenChamber asks to approve the extension's local service, approve it.
5. Check that "Settings Sync" is listed under Settings → Extensions and is turned on.

## How it works

1. **Install it on one machine.** That machine runs the panel and manages the others.
2. **Your machines show up on their own.** Every machine in Settings → Remote Instances, and this machine, is listed automatically. To add a machine, add it there. "Stop syncing" takes one out of the list; "Sync again" brings it back. Without the desktop app, paste a device link instead (Settings → Remote Instances → Add a device on that machine).
3. **Install Settings Sync there.** Every machine needs its own copy. Press **Install Settings Sync there** in the panel; it installs, approves and connects the copy in one step.
4. **Pick the parent.** The others are compared with it. Changing it writes nothing.
5. **See the differences.** Settings Sync reads every machine every 30 seconds and shows only the settings that differ, unless you turn on "Show all settings".
6. **Copy what you want.** Copy one setting to one machine, to all machines, or a whole category. You can also copy a machine's value into the parent.
7. **Choose what each machine follows.** Turn categories on or off per machine, or keep a single setting different on one machine.

Before it writes, Settings Sync checks that both values are still the ones you saw, and that a model, agent or theme in the value exists on the target. Open windows on the target update right away; the panel tells you when it could not confirm that.

Desktop app and browser windows on a machine share one row per setting; phones have their own row. Turn on "Each window type separately" to compare them one by one.

## What syncs

OpenChamber's own look and behavior settings, in categories:

| Category | Followed by default | Examples |
|---|---|---|
| Theme | yes | light and dark theme, system theme |
| Look | yes | fonts, sizes, chat width, language |
| Sidebar | yes | view mode, grouping, sections shown |
| Chat display | yes | reasoning traces, render modes |
| Files, Git, terminal | yes | diff layout, editor options |
| Composer and sessions | yes | enter to send, session tabs, cost alerts |
| Notifications | yes | what notifies you and how |
| Models and usage | yes | favorite and hidden models, usage display |
| Default models | yes | default, small, fallback and walkthrough models |
| Personal text | no | custom instructions, notification templates |
| Layout lists | no | sidebar pages, Work Status layout |

**Never synced:** passwords, tokens and pairing data, paths and ports, window state, server and tunnel settings, recent models and usage history, OpenCode configuration (providers, agents, skills, MCP servers), sessions and projects.

## Security and privacy

- **Your machines only.** Settings Sync talks only to machines you add yourself, through your own Remote Instances connections or a device link you create. It has no server, no account and no cloud service. Nobody else can find or join your machines through it.
- **One manager per machine.** When you install Settings Sync on a machine from the panel, that copy is claimed by the machine that installed it. It reads and writes settings only for that machine. Another machine can take over only after you choose "Manage from here instead" on the managed machine.
- **What stays on each machine.** Each copy reads and writes only its own OpenChamber settings file, and only the settings listed above. Nothing else leaves the machine.
- **Same access as OpenChamber.** Anyone who can already sign in to an OpenChamber instance can use Settings Sync there, just as they can use OpenChamber's own settings screen.
- **Keys stay local.** Connection tokens from Remote Instances are read where they are and never copied. A machine added by device link has its key kept in a file only your user can read. Removing a machine here does not remove its entry under Settings → Remote Instances on that machine; remove it there too.
- **Direct address only.** Every machine must be reachable directly, on your home network or through a VPN. Links that only offer the OpenChamber relay are refused.
- **Set a password.** Set a password on every OpenChamber that other machines on your network can reach. Without one, anyone on that network can use that OpenChamber fully, Settings Sync and the machines it manages included.
- **Plain HTTP.** Settings Sync uses the same connections as OpenChamber's Remote Instances. Over plain `http://` anyone who can watch your network can read them; use HTTPS, or only a network you trust.

## Limits

- **Offline machines** show as offline and catch up when they are back.
- **No resets.** Settings Sync copies values. It cannot reset a setting to the OpenChamber default, so a difference where the parent uses the default shows as blocked.
- **Same-moment edits.** If someone changes the same setting on the target in the same second, one of the two changes wins.
- **VS Code** does not load extensions, so it is not included.

More detail: `docs/known-issues.md`.

## Development

```sh
npm install
npm test               # unit tests
npm run typecheck
npm run build          # checks the catalog against the installed OpenChamber, then builds the service and the panel
npx openchamber-guest-check .
```

The built `service/main.js` and `panel/main.js` are committed because a Git install needs them. Raise `version` in `package.json` for every release so OpenChamber offers the update. `tools/scratch/` starts isolated scratch OpenChamber instances for the end-to-end run in `test/e2e/`; see `tools/scratch/README.md`.

## License

MIT
