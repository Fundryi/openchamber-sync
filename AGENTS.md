# Project rules

OpenChamber settings sync: keeps OpenChamber settings in step across several instances (desktop PCs on Windows, macOS or Linux, and an always-on server), lets each machine keep chosen settings different on purpose, and asks before it applies a change from another machine. Phones are clients of an instance and get settings through it.

Status and resume point: `STATE.md`, kept locally and never committed (it records live operations on real machines). Design: `docs/superpowers/specs/`. Research notes with evidence: `research/notes/`.

- Facts in docs and code carry evidence: a path with line numbers in the `research/vendor/` clones, or a URL. Anything not verified is labeled as such. No guessed facts.
- `research/vendor/` holds read-only upstream clones and the SDK tarball (gitignored; `research/README.md` lists sources and commits). Refresh them with `git pull`; never edit them.
- Never write a live OpenChamber config (PC or server) during development or tests without the owner's go. Tests run against a scratch config dir.
- This repo will be public. Commit only this project's own work: never upstream code or packages (link and pin them instead), never generated output a build recreates, except the built extension files a Git install of the extension needs (`service/main.js`, `panel/main.js`, the generated built-in theme list). No private data in any committed file: no hostnames, IPs, tokens, usernames, local paths (use `~/` or repo-relative paths), real setting values from a live config, or details of the owner's machines and schedules; those go in `CLAUDE.local.md`. Scan the files `git status` would add before every commit. Test fixtures use reserved documentation values only: IPs from 192.0.2.0/24, 198.51.100.0/24 or 203.0.113.0/24, hostnames under `.example` or `.test`.
