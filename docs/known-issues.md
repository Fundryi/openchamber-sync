# Known issues (version 1)

Found in review or testing, judged not to block version 1: none of them loses data, leaks a secret, or writes a setting without the user's click. Fixed later only if they show up in real use.

## Applying settings

- **Same-moment edits.** The copy on the target checks the value and the file right before it writes, but a change saved on the target in the same instant can still be overwritten.
- **Timed-out write.** If a write gets no answer, the result says the machine is offline even though the write may have landed. The next read shows the real value.
- **"Open windows updated" is a signal, not a look.** It means OpenChamber on that machine announced a settings change to its open windows within 8 seconds after the copy. Another settings change on that machine in the same seconds would count too.
- **The parent's own other window type.** Desktop app and browser rows take the parent's main window (desktop app on a machine running the desktop app, else browser). The parent's other window type is not compared; a change only there makes a copy shown before it come back as changed meanwhile.
- **Main window guess.** A machine counts as a desktop app machine when OpenChamber reports the desktop runtime, or for This PC when its settings file holds the desktop app's connection fields. A server that once ran the desktop app can keep those fields.
- **No removals; resets write the default.** Settings Sync never removes a setting or a per-view override, because a removed value does not reach open windows. Reset to default writes OpenChamber's default as a real value, and only for settings whose default is proven in OpenChamber's source (`src/shared/defaults.ts`, with a source line per key). A difference where the parent uses the default of any other setting stays blocked. A machine whose value equals the proven default counts as the same as a parent that leaves it unset. Chat width's default follows the parent's own legacy wide-chat switch (`wider` when it is on, else `default`), as OpenChamber reads it.
- **The active theme follows the copied palette.** OpenChamber's hidden `themeId` (the theme a window shows right now) is not compared. A theme copy where the parent has none sets it to the parent's light or dark theme, matching which of the two the target showed; a `themeId` that matched neither stays and OpenChamber recomputes it when its light or dark theme changes.
- **Copy anyway writes a value the target cannot use yet.** For a model, agent, provider or theme the target does not have, Copy anyway writes the parent's value regardless; OpenChamber there falls back until it gets that model or theme.
- **Fresh machines.** A machine whose OpenChamber has never saved a setting has no preferences file yet; writes to it are refused until one setting is changed there once.
- **OpenChamber's mirror file.** After taking in a changed preference, OpenChamber also updates its own `settings.json` mirror, the same as after a change in its settings screen.

- **Machine-wide settings go through OpenChamber.** The settings under "This machine's OpenChamber" are read from that machine's `settings.json` and changed through its own OpenChamber settings route, which needs the machine's connection; a machine whose own OpenChamber cannot be reached keeps its value and the copy says so. A browser provider named by an extension that the target does not have falls back to the built-in browser there when an agent uses it.
- **Settings each window keeps.** Device settings live in each window's own storage and are not compared.

## Machines

- **Managers are never claimed on their own.** A newly listed machine is claimed automatically only when its Settings Sync is free and manages no other machine; otherwise it waits for Manage from here, which refuses a machine that manages others. Install and Update follow the same rule: they install or update, and leave a manager unclaimed. Two machines that list each other at the very same moment can still both claim the other.
- **Settings Sync on every machine.** A machine without its own copy of Settings Sync is listed but not compared until Install is pressed for it.
- **Updates follow the version.** "Update there" appears only when the package version differs.
- **Device-link machines.** A machine added by device link (not from Remote Instances) keeps that machine's key in an owner-only file on the managing machine.
- **First-seen identity.** A Remote Instances entry without a saved relay identity is trusted by the identity it answers with when it is added.
- **Same access as OpenChamber.** Anyone already allowed into OpenChamber on a machine can use Settings Sync there too: claim an unmanaged copy, reset a claim, or start an install from that machine, just as they could change settings or extensions through OpenChamber itself.
- **Failed update.** If an update fails at its last step, OpenChamber's own replace can leave that machine without Settings Sync; its saved choices stay, and Install puts it back.
- **Address change mid-check.** A machine's address changing between the identity check and the next request in the same instant is not caught.
- **Relay traffic.** A machine Settings Sync cannot reach directly is reached through OpenChamber's hosted Private Relay, end-to-end encrypted between the two machines.
- **OpenChamber without a password.** Set a password on every OpenChamber that other machines on your network can reach. Without one, anyone on that network can use that OpenChamber fully, Settings Sync and the machines it manages included.
- **Plain HTTP.** Settings Sync uses the same connections as OpenChamber's Remote Instances. Over plain `http://` anyone who can watch your network can read them; use HTTPS, or only a network you trust. Machine settings in the panel say so for every machine reached over plain HTTP.

## Extensions, accounts and coding tools

- **Read through the machine's own OpenChamber.** Each machine's Settings Sync reads its extensions, accounts and providers from its own OpenChamber over loopback, with the connection the managing machine already uses for it. That connection is passed along for this call only and never stored there.
- **This PC signs in with the desktop app's password.** From OpenChamber 2.9.2 the desktop app keeps its window's token in memory only, so the token saved in `settings.json` no longer opens This PC's own OpenChamber. Settings Sync then calls it without a token (enough when no UI password is set) or signs in with the desktop UI password from that same `settings.json`, over loopback only, and never for a request that came from another machine. If neither works, the Extensions and Accounts tabs, machine-wide settings and extension copies into This PC say "Settings Sync could not sign in to OpenChamber on this machine." A browser install (`openchamber serve`) has no This PC entry and is not affected.
- **Some account checks are not pure reads.** OpenChamber's own account and tracker status routes can refresh or settle a sign-in while they answer; Settings Sync calls the account lists and tracker status, the same as OpenChamber's settings screens do.
- **Secret scrubber is a pattern check.** Every text in these tabs passes a scrubber (key prefixes, bearer values, URL user info and query, long random-looking strings). A secret with none of these marks, such as a short plain password in an agent or MCP name, would still show.
- **ZIP copies have a size limit.** A ZIP-installed extension is copied as a ZIP of its installed folder through Settings Sync; above about 5 MB it is refused. Its saved data, logins and approvals of its own stay on the source machine.
- **Git copies install the current state of the address.** A Git copy installs what the address (and its pinned branch or tag) holds now, which can be newer than the source machine's copy.
- **Coding tools are compared, not copied.** Only the listed settings, plugin and marketplace names, MCP server names and the three global instruction files are read; nothing in these tools is ever written.

## Scratch harness (development only)

- **Stop check edge cases.** On Linux, a process whose only link to the instance is an environment variable naming an already deleted scratch folder is not found; on Windows, the Linux branch does not recheck a Windows listener on the Linux instance's port. The normal run stops instances before deleting their folders, so this does not affect it.
- **Stop probe isolation.** Two copies of `test/e2e/stop-probe.mjs` running at once share a listener script path and can stop each other's listener.
- **Port override.** `SYNC_SCRATCH_PROBE_PORT`, if exported in the shell, also applies to the normal end-to-end run and gives all three instances one port. Only the probe should set it.
