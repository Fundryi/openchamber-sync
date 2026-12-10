# Settings Sync for OpenChamber

**See the OpenChamber settings of all your machines side by side, and copy the ones you want with one click.**

[![Version](https://img.shields.io/github/package-json/v/Fundryi/openchamber-sync?label=version)](package.json)
[![License: MIT](https://img.shields.io/github/license/Fundryi/openchamber-sync)](LICENSE)
[![OpenChamber extension](https://img.shields.io/badge/OpenChamber-extension-blue)](https://github.com/openchamber/openchamber)

![Settings Sync as a full-screen page: three machines, the differences between them, and a Copy button in every cell](docs/images/hero-page-dark.png)

Settings Sync is an extension for [OpenChamber](https://github.com/openchamber/openchamber). You run OpenChamber on a desktop PC, a laptop, a server. Over time their themes, fonts and default models drift apart. Settings Sync shows you where, and lets you bring them back in line, one setting at a time or a whole category at once.

## Why use it

- **The same look everywhere.** Theme, fonts, chat width, default models: set them once, copy them to every machine.
- **Differences side by side.** One table, one column per machine. Only the settings that differ are shown.
- **One click per change.** Copy one setting to one machine, to all machines, or a whole category.
- **Nothing changes on its own.** Settings Sync never writes a setting unless you press a Copy button.
- **At home and away.** It talks to your machines directly on your network, or through OpenChamber's relay, which is end-to-end encrypted.

## Install

You need OpenChamber 2.8.1 or newer.

1. In OpenChamber, open **Settings → Extensions** and press **Add**.
2. Paste this address and press **Add**:

   ```text
   https://github.com/Fundryi/openchamber-sync
   ```

3. OpenChamber asks **"Allow Settings Sync?"** and lists **"Run a local service"**. Press **Allow and enable**. Settings Sync needs this small background program to read and write settings.
4. Open Settings Sync: left sidebar → **Pages** → **Settings Sync**. It opens as a full-screen page. On a phone, open the sessions and projects list and choose **More** → **Settings Sync**.

<img src="docs/images/pages-entry.png" alt="The Pages list in OpenChamber's left sidebar, with Settings Sync as the last entry" width="400">

### Add your other machines

Settings Sync uses the machines you already connected in OpenChamber.

1. **Connect the machine in OpenChamber.** Add it under **Settings → Remote Instances**, if it is not there yet. It shows up in Settings Sync on its own, with the same name.
2. **Press "Install Settings Sync there"** next to the machine. Settings Sync installs itself on that machine from GitHub, allows it and connects it, in one step. If that machine cannot reach GitHub, it gets a copy of this machine's files instead, and the panel tells you.
3. **Pick the parent.** The parent is the machine the others are compared with. Choosing it changes nothing.

![The machine list: This PC is the parent, Server is ready, Laptop shows an Install Settings Sync there button](docs/images/install-there.png)

No desktop app on this machine? Paste a device link instead: on the other machine, open **Settings → Remote Instances → Add a device**, copy the link, and paste it into **Add a machine** in Settings Sync.

To take a machine out, open its **Settings** in the machine list and press **Stop syncing**. **Sync again** brings it back.

### Update

Open **Settings → Extensions**, press **Check for updates**, then **Update** next to Settings Sync. When a machine runs an older copy, the machine list shows **Update there**: press it to update that machine too.

### Install with an AI agent

Give an agent on the machine these steps:

```text
1. Open OpenChamber on this machine.
2. Go to Settings → Extensions → Add.
3. Add the extension from https://github.com/Fundryi/openchamber-sync
4. When OpenChamber asks to approve the extension's local service ("Run a local service"), approve it.
5. Check that "Settings Sync" is listed under Settings → Extensions and is turned on.
```

## How it works

```mermaid
flowchart LR
    pc["This PC<br/>Settings Sync panel<br/>(managing machine)"]
    server["Server<br/>Settings Sync copy"]
    laptop["Laptop<br/>Settings Sync copy"]
    pc -- "read and copy settings" --> server
    pc -- "read and copy settings" --> laptop
    pc --- pfile[("This PC's own<br/>settings")]
    server --- sfile[("Server's own<br/>settings")]
    laptop --- lfile[("Laptop's own<br/>settings")]
```

One machine runs the panel and manages the others. Every other machine runs its own copy of Settings Sync. That copy reads and writes that machine's own OpenChamber settings only when the managing machine asks, and for the other tabs it sends scrubbed summaries of its extensions, accounts and coding tools.

### The parent

You pick one machine as the parent. Every other machine is compared with it. Changing the parent writes nothing. You can also copy a value the other way, from a machine into the parent.

### Differences

Settings Sync reads every machine every 30 seconds. The table shows only the settings that differ from the parent; turn on **Show all settings** to see everything. New differences get a **New** badge until you press **Mark as seen**.

For each machine you choose what it follows. Turn whole categories on or off, or press **Keep different here** to leave one setting alone on one machine.

### Copy A → B

Every button says exactly what happens. **Copy This PC → Server** copies the parent's value to Server. **Copy This PC → all 2 machines** does it for every machine at once. Tick several settings or a whole category, and one button copies them all.

![One setting, Theme, with the parent's value and each machine's value labelled, and Copy buttons from This PC to Server and to Laptop](docs/images/difference-row.png)

Before it writes, Settings Sync checks two things:

- Both values are still the ones you saw. If someone changed one in the meantime, nothing is copied and you see the new values.
- A model, agent or theme named in the value exists on the target. If not, the copy is blocked and the panel says why; **Copy anyway** writes it regardless.

### Desktop app, browser and phone

OpenChamber keeps separate settings for its desktop app, its browser view and its phone view. Settings Sync puts them in two rows:

- **Desktop app and browser** share one row. A copy writes to both, so the machine looks the same whichever way you open it.
- **Phones** have their own row.

Turn on **Each window type separately** to compare desktop app and browser one by one.

<img src="docs/images/phone-dark.png" alt="Settings Sync on a phone: one card per setting, with Server's value, the parent's value and a Copy button" width="300">

### Open windows update right away

After a copy, OpenChamber on that machine tells its open windows to reload their settings. Settings Sync waits up to 8 seconds for that signal and tells you what happened:

- **"Copied to Server (desktop app and browser). Open windows there updated."**
- If the signal did not come, it says so and asks you to reload the windows there.

## What syncs

OpenChamber's own look and behavior settings, in categories. Each machine follows a category or not; you can change that per machine.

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
| This machine's OpenChamber | yes | agent tool switches (web, terminal, memory, image and others), message search, session auto delete, merged worktree cleanup; one value for the whole machine, every window |

The full list is in [`src/shared/catalog.ts`](src/shared/catalog.ts).

**Never synced:** settings each window keeps for itself, passwords, tokens and pairing data, paths and ports, window state, server and tunnel settings, recent models and usage history, OpenCode configuration (providers, agents, skills, MCP servers), sessions and projects.

## Security and privacy

- **Your machines only.** Settings Sync talks only to machines you add yourself: your own Remote Instances connections, or a device link you create. It has no server of its own, no account and no cloud service. Nobody else can find or join your machines through it.
- **One manager per machine.** A copy installed from the panel belongs to the machine that installed it. Another machine can take over only after you press **Manage from here instead** on the managed machine itself.
- **Only settings and extensions are written.** Each copy writes only its own machine's OpenChamber settings, and only the settings listed above. Machine-wide settings are changed through that machine's own OpenChamber, never by editing its files directly. Extensions are installed, updated and approved only after you confirm, through the target's own OpenChamber. Accounts, providers and coding tools are never written. For the other tabs a copy sends scrubbed summaries of its extensions, accounts, providers and coding tools, a masked instruction file when you open its difference, and an extension's folder when you copy one installed from a ZIP.
- **Same access as OpenChamber.** Anyone who can already sign in to an OpenChamber can use Settings Sync there, just as they can use OpenChamber's own settings screen.
- **Keys stay where they are.** Connection tokens from Remote Instances are read in place and never copied. A machine added by device link has its key kept in a file only your user can read.
- **Removing is two places.** Taking a machine out of Settings Sync does not remove its entry under **Settings → Remote Instances** on that machine. Remove it there too.
- **The relay cannot read your settings.** When a machine is not reachable on your network, Settings Sync can go through OpenChamber's relay. That connection is end-to-end encrypted (only your two machines hold the keys).
- **Set a password.** Set a password on every OpenChamber that other machines can reach. Without one, anyone on that network can use that OpenChamber fully, Settings Sync and the machines it manages included.
- **Plain HTTP can be read.** Settings Sync uses the same connections as OpenChamber's Remote Instances. Over plain `http://`, anyone who can watch your network can read them. Use HTTPS, or only a network you trust.

## Limits

- **Offline machines** show as offline and catch up when they are back.
- **Resets write the default.** When the parent leaves a setting at OpenChamber's default and another machine changed it, **Reset to default** writes that default there, for the settings whose default is known from OpenChamber's source. Other such differences stay blocked. A value equal to the default counts as the same.
- **Same-moment edits.** If someone changes the same setting on the target in the same second, one of the two changes wins.
- **VS Code** does not load extensions, so it is not included.

The full list: [`docs/known-issues.md`](docs/known-issues.md).

## FAQ

**Does it need a server?**
No. Any OpenChamber can be the managing machine: your desktop PC, a laptop or a server. Settings Sync has no server or cloud of its own.

**What if a machine is off?**
It shows as offline. Its differences come back when it is on again, and you copy what you want then. Nothing is queued behind your back.

**Is my data sent anywhere?**
Only between your own machines. Settings travel from one of your OpenChamber instances to another, directly or through OpenChamber's relay. The relay only passes on encrypted data it cannot read. Nothing goes to the author of this extension or anyone else.

**Can strangers join my sync?**
No. There is no shared group to join. Settings Sync only knows the machines you connected yourself, and each copy answers only to the machine that manages it.

**Will it overwrite something by accident?**
Only what you click. Each button names the source and the target, and a value that changed since you looked is not copied.

**Does it sync my OpenCode setup, like providers, agents or MCP servers?**
No, it never writes them. It shows OpenCode providers, agents and MCP servers side by side for comparison, and copies only OpenChamber's own settings and extensions. See [What syncs](#what-syncs).

**Can I keep one setting different on one machine?**
Yes. Press **Keep different here** on that setting, or turn off a whole category for that machine in its **Settings**.

## Development

```sh
npm install
npm test               # unit tests
npm run typecheck
npm run build          # checks the catalog against the installed OpenChamber, then builds the service and the panel
npx openchamber-guest-check .
```

The built `service/main.js` and `panel/main.js` are committed, because an install from GitHub needs them. Raise `version` in `package.json` for every release so OpenChamber offers the update.

`tools/scratch/` starts isolated test copies of OpenChamber for the end-to-end run in `test/e2e/`. See [`tools/scratch/README.md`](tools/scratch/README.md).

## License

[MIT](LICENSE)
