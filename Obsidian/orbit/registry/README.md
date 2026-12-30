# Orbit Feature Registry

English | [简体中文](README.zh-CN.md)

This folder holds the repository-owned data for `npm run check:registry`:

- `modules.jsonl`: registered module IDs, bilingual names, duties, zones, waves, and default dependencies.
- `words.jsonl`: shared glossary, forbidden terms, mixed pairs, plain exceptions, and team-only words.
- `origins.txt`: frozen origin keys from the legacy survey and feature inventory.
- `released-team.txt` and `released-personal.txt`: frozen keys for the nine [declaration kinds](../src/shared/registry.ts) in the previous Team and Personal editions.
- `old/<module>.jsonl`: origin mappings, machine-checked lives-on rows (`reader`, `test`, optional `successor`), and source-cited retirement records (`why`, `source`) for each module, sorted by `old` key.
- `old.jsonl`: optional shared origin/retirement file (kept empty once per-module files live under `old/`).
- `tools.jsonl`: optional declarations for external CLI, packaging, installer, and test-runner scripts (`id`, `feature`, `at`, `zh`, `en`, optional `replaces`). Multiple unique `id` entries may cite the same `at` path. Nothing in `src/` imports this file, so it stays out of `main.js`.
- `asks.ts`: single list of gated operations (`agent: "never"`, `agent: "asks"`, `shown: true`), settings that an agent changes only after asking (`agent: "asks"`) and confirmation uses (`stays` with the rule that allows each, and `goes` by zone which may only shrink), verified by `test/registry/asks.test.ts`.
- `open-records.ts`: shared records that every member may change because no access rule protects them, each with its reason, verified by `test/registry/open-records.test.ts`.

Product feature lists live beside each module at `Obsidian/orbit/src/modules/<module>/features.ts`. Contracts at `src/contracts/<module>.ts`, `src/modules/<module>/contract.ts`, or `src/kernel/own.ts` may also export `retired: readonly { key: OldKey; why: string }[]` for retired released keys.

## Finding the code behind a feature

Run `node Obsidian/orbit/scripts/registry.ts --show` from the repository root. A feature’s `items` come from its declared operations and other contract entries, including contribution points, contributions and event handlers, or from `registry/tools.jsonl`. A test tag records evidence, not the implementation.

If the same declaration also serves a different feature, list its reference on that feature’s row under `refs`, for example `["command:inbox.open", "command:activity.open", "command:notify.send-test"]`. Each reference must identify exactly one declared item. A label or a setting for another feature does not describe the code behind a control.

When no declaration names the feature, set `code` on its row in `features.ts`. Use the file and its actual symbol, for example `src/modules/export/pdf/page-layout.ts#buildPageRuleCss`. Point to a function, initialized binding, class or method, or default export in `src/` or `scripts/`. In `src/contracts/`, use `code` only for exported implementations, not labels or operation and setting descriptions. For a layout defined entirely in a stylesheet, give its exact selector after `#`. The check rejects an unlinked row and a missing or renamed target. It does not prove that the chosen code implements the feature; check that against the behavior test.

## Platform coverage (`platforms`)

Each row in `features.ts` carries `platforms` as `"all"` or an exception object over `mac`, `windows`, `linux`, `tablet`, `phone`, and `mobile` (which stands for `tablet` and `phone` together and cannot appear beside either). Only exceptions are listed; omitted platforms work as designed. Each exception begins with `"another way: "` or `"no: "` and gives one English sentence; marking all five as `"no"` is refused. Rows without `platforms` are counted per module while unfilled, refused as soon as another row of the same module names `platforms`, and refused everywhere under `--release`. Like `what`, `platforms` is for builders: nothing in `src/` imports `features.ts`, so neither reaches `main.js`.

## Released-name lives-on and retirement rows

Released Team and Personal keys that live on under another kind, shared reader, or renamed mechanism — or that were explicitly retired — are recorded in `old/<module>.jsonl` and checked against the repository on disk:

- Lives-on rows (`old`, `reader`, `test`, optional `successor`):
  - `reader`: `Obsidian/orbit/src/<file>#<symbol>`. The checker verifies that the file exists and declares `<symbol>` outside comments, and refuses dropped-item lists (`DROPPED_*` in `src/shared/old-settings*.ts` and `left(...)` entries in `src/modules/transfer/places.ts`).
  - `test`: `Obsidian/orbit/test/<file>.test.<ext>#<probe>`. The checker verifies that the file exists, defines `test()` or `it()` cases, and contains `<probe>` outside comments.
  - `successor` (optional): one declared item (`<kind>:<id>`) or feature (`feature:<id>`), or a non-empty list of them when one old item split across several successors. Required whenever the fixed literal part of `old` does not appear in the active reader code or test file. Run `node Obsidian/orbit/scripts/registry.ts --renamed-lives-on` to list every row carrying `successor` for audit.
- Retired released rows (`old`, `why`, `source`): retiring a released `team/*` or `personal/*` key in `old/<module>.jsonl` requires a verifiable `source` (`owner:<rev>#<id>`, `contract:src/<path>.ts`, or `doc:<path>#<anchor>` whose file exists in the repository); bare free-text retirements are refused.

<a id="owner-2026-12-30"></a>
## Owner decision 2026-12-30: retire 98 legacy names

On 2026-12-30 the owner approved retiring 98 legacy Team and Personal keys (可以不再读取旧名字). Those names no longer need a runtime reader. Their rows in `old/<module>.jsonl` carry `"source": "doc:Obsidian/orbit/registry/README.md#owner-2026-12-30"`, and any existing files stay on disk untouched. Everything else without a verified runtime reader and asserting test stays open in `--release --all`; only these 98 keys and the two earlier owner-approved retirements (`owner:bc4740f21#work/board.bases-view` and `owner:bc4740f21#Q10`) are recorded as retired.

<a id="owner-2026-12-30-0337"></a>
## Owner decision 2026-12-30 03:37: retire 29 legacy display, marker, plugin-sync and command keys

At 03:37 on 2026-12-30 the owner retired all 29 remaining legacy keys: the 15 old Board display settings, the last-opened project, the third-party plugin sync settings and snapshot record, the saved Obsidian Git values, the 4 page marker properties, and the 3 operations and command (都不带). Their rows in `old/<module>.jsonl` carry `"source": "doc:Obsidian/orbit/registry/README.md#owner-2026-12-30-0337"`. Files already on disk remain untouched, and this decision covers no key outside those 29.

<a id="owner-2026-12-30-0341"></a>
## Owner decision 2026-12-30 03:41: old data need not be carried over

At 03:41 on 2026-12-30 the owner decided that every function moves to the new version, while old data and compatibility with old versions need not be considered (功能是要迁移过来重构的，只是很多就数据处理和版本兼容不用考虑). The takeover therefore offers only the parts without a known fault. On this basis 19 released keys are retired: the signing keys an old device trusted (`team/orbit-sync/setting/signersPin`, whose function lives on as the operation `guard.pin-signers`); the switch that turned the old Sync on or off (`team/orbit-sync/setting/enabled`, now `sync.git` with `config.device-sync-choice`); the 12 internal state files and folders the old Sync kept under `.git/orbit-sync/` (`emptied.json`, `half-moves.json`, `held-aside`, `held-config.json`, `held-conflicts`, `held-deletes.json`, `held-merges.json`, `held-since.json`, `kept`, `private-moves.jsonl`, `pull.json`, `renames.json`); the old plugin release notices under `Collaboration/records/releases/`; the journal staging files under `Collaboration/log/staging/`; the two Projects snapshot caches under `<config>/plugins/orbit-projects/snapshots/<repo>.json`; and the unused Orbit Sync `local.json` settings file. Their rows carry `"source": "doc:Obsidian/orbit/registry/README.md#owner-2026-12-30-0341"`, the quotation above stays, and the old files stay where they are.

## Import a module’s feature list

Do not create an empty `features.ts` or fill it with placeholders. Once the module’s feature list is ready in `<staging>/features/<module>.jsonl`, import it with:

```sh
node Obsidian/orbit/scripts/registry/import.ts <staging-registry-dir> <module> [<module>...]
```

The importer requires at least one module name and refuses modules whose `features.ts` already exists unless `--replace` is passed. Pass `--sync-vocab` if `words.jsonl` or `modules.jsonl` also changed in staging. Verify 1:1 parity of product feature rows and old origin keys, then run the registry check:

```sh
node Obsidian/orbit/scripts/registry/import.ts --verify <staging-registry-dir> <module> [<module>...]
npm run check:registry
```
