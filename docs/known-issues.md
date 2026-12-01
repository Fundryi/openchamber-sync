# Known issues (version 1)

Found in review or testing, judged not to block version 1: none of them loses data, leaks a secret, or writes a setting without the user's click. Fixed later only if they show up in real use.

## Applying settings

- **Same-moment edits.** The copy on the target checks the value and the file right before it writes, but a change saved on the target in the same instant can still be overwritten.
- **Timed-out write.** If a write gets no answer, the result says the machine is offline even though the write may have landed. The next read shows the real value.
- **"Open windows updated" is a signal, not a look.** It means OpenChamber on that machine announced a settings change to its open windows within 8 seconds after the copy. Another settings change on that machine in the same seconds would count too.
- **The parent's own other window type.** Desktop app and browser rows take the parent's main window (desktop app on a machine running the desktop app, else browser). The parent's other window type is not compared; a change only there makes a copy shown before it come back as changed meanwhile.
- **Main window guess.** A machine counts as a desktop app machine when OpenChamber reports the desktop runtime, or for This PC when its settings file holds the desktop app's connection fields. A server that once ran the desktop app can keep those fields.
- **No removals.** Version 1 copies values; it never removes a setting or a per-view override. A difference where the parent uses the OpenChamber default shows as blocked.
- **Fresh machines.** A machine whose OpenChamber has never saved a setting has no preferences file yet; writes to it are refused until one setting is changed there once.
- **OpenChamber's mirror file.** After taking in a changed preference, OpenChamber also updates its own `settings.json` mirror, the same as after a change in its settings screen.

## Machines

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

## Scratch harness (development only)

- **Stop check edge cases.** On Linux, a process whose only link to the instance is an environment variable naming an already deleted scratch folder is not found; on Windows, the Linux branch does not recheck a Windows listener on the Linux instance's port. The normal run stops instances before deleting their folders, so this does not affect it.
- **Stop probe isolation.** Two copies of `test/e2e/stop-probe.mjs` running at once share a listener script path and can stop each other's listener.
- **Port override.** `SYNC_SCRATCH_PROBE_PORT`, if exported in the shell, also applies to the normal end-to-end run and gives all three instances one port. Only the probe should set it.
