# Research

- `notes/`: one file per research question. Evidence paths are relative to `vendor/`.
- `BRIEF.md`: the shared brief the research tasks followed.
- `vendor/`: upstream sources the notes cite. Not committed. Fetch them with the commands below, from this folder.

The notes were written against these commits (2026-11-27):

| Folder | Source | Commit |
|---|---|---|
| `openchamber` | https://github.com/openchamber/openchamber | f613498 |
| `openchamber-relay` | https://github.com/openchamber/openchamber-relay | 3b8791c |
| `openchamber-resource-monitor` | https://github.com/openchamber/openchamber-resource-monitor | ea43f7f |
| `openchamber-extension-docker` | https://github.com/openchamber/openchamber-extension-docker | 02e7011 |
| `opencode` | https://github.com/anomalyco/opencode | 2b8f912 |
| `sdk/package` | npm `@openchamber/sdk` | 2.8.1 |

```sh
mkdir -p vendor/sdk && cd vendor
for r in openchamber openchamber-relay openchamber-resource-monitor openchamber-extension-docker; do git clone https://github.com/openchamber/$r.git; done
git clone https://github.com/anomalyco/opencode.git
cd sdk && npm pack @openchamber/sdk@2.8.1 && tar -xzf openchamber-sdk-2.8.1.tgz
```

To match the notes exactly, check out the listed commit in each clone.
