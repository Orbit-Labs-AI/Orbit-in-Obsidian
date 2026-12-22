---
added: 2026-11-15
updated: 2026-12-23
---

# Documentation Maintenance Specification

Domain: Orbit in Obsidian Team. Type: Procedure.

## 1. Mandatory Same-Round Synchronization Rule

Every code change that adds, removes, renames, or alters a user-visible feature, command, context-menu item, setting, storage path, plugin API, or `agent.mjs` operation MUST update both repository documentation and team member usage guides in the same work round.

1. Contributors and agents MUST NOT defer documentation updates to a follow-up pull request or release batch.
2. A feature, command, or UI change with stale documentation in any required surface is incomplete and MUST NOT be marked ready for review or release.
3. Pure internal refactors that preserve all external behavior, UI controls, settings, and APIs MAY omit human guide updates, provided all contract statements in `docs/agent/` remain accurate.

## 2. Documentation Surfaces and Audience Boundaries

Orbit in Obsidian Team maintains distinct documentation surfaces by audience. Each surface has strict language and content rules:

| Surface | Path | Language | Audience and Rules |
| --- | --- | --- | --- |
| **Agent specs** | `docs/agent/orbit-collab/*.md`, `Obsidian/orbit-collab-core/CONTRACT.md` | English first, then a complete Simplified Chinese page `<name>.zh-CN.md` beside it, as soon as the page is rewritten ([policy](../../../CONTRIBUTING.md#language-and-documentation-policy)) | Engineers and AI agents. Controlled technical English, numbered sections, stable anchors, exact schemas, and `MUST` / `MUST NOT` / `MAY` invariants. |
| **Human product docs (EN)** | `docs/human/en-US/orbit-collab/*.md` | English | End users, evaluators, and maintainers. Task-oriented prose, clean hierarchy, minimal inline code backticks, and full section parity with `zh-CN`. |
| **Human product docs (ZH)** | `docs/human/zh-CN/orbit-collab/*.md` | Simplified Chinese | End users, evaluators, and maintainers. Natural Chinese prose (not literal machine translation), `“”` quotation marks, and full section parity with `en-US`. |
| **Package READMEs** | `README.md`, `README.zh-CN.md`, `Obsidian/*/README.md`, `Obsidian/*/README.zh-CN.md` | English and Simplified Chinese | Package visitors and standalone plugin installers. Setup, commands, settings tables, data/privacy summary, and links into `docs/`. |
| **Team member guides** | Shared team vault usage guides and UI screenshots | Simplified Chinese (human areas) / English (agent guides) | Active workspace members. Updated in the same round when an operator works across the workspace; public repository docs MUST NOT link to internal team-vault paths. |

## 3. Authoring and Isolation Invariants

### 3.1 Separate Composition by Audience and Language

1. Authors MUST write `docs/human/en-US/` and `docs/human/zh-CN/` for human readers. Authors MUST NOT copy or translate `docs/agent/` specifications directly into `docs/human/`.
2. Every file in `docs/human/en-US/orbit-collab/` MUST have a matching file with the identical filename in `docs/human/zh-CN/orbit-collab/`, and matching section structure (`##` and `###` count and order).
3. Human pages created or substantially rewritten by an agent MUST carry YAML front matter (`added`, `updated` when edited on a later date, `origin: agent`, `status: review`), a `# Title` H1 heading for GitHub rendering, and the unreviewed-agent callout (`> [!CAUTION]`) immediately below the H1 heading until a person approves the page.

### 3.2 Public Repository Hygiene

1. Files in this repository (`Orbit-Labs-AI/Orbit-in-Obsidian`) MUST NOT contain links, relative paths, or wiki links pointing to files inside a private or shared team vault. When a historical team decision is relevant, describe the rule in plain words without internal links.
2. Human prose MUST use product names with spaces (`Orbit in Obsidian Team`, `Orbit in Obsidian Personal`, `Orbit Split View`, `Orbit Projects`, `Orbit Cards`) rather than directory slugs (`split-explorer`, `tweet-card`), except when naming a filesystem path, plugin ID, or CLI command.
3. Human prose MUST keep inline backticks to actual commands, file paths, front-matter property keys, and literal syntax tokens. UI button labels and view names use bold text instead of backticks.
4. Nested bullet lists MUST indent with tabs (`\t- `) rather than two spaces.

### 3.3 Diagram Compatibility

Repository Markdown renders both on GitHub (Mermaid 11+) and inside Obsidian 1.14 (Mermaid 11.13) and 1.15+ (Pele 1.8 / Mermaid 12.1+). Diagrams in repository docs MUST obey these invariants:

1. Diagrams MUST use standard Mermaid types supported by both GitHub and Obsidian (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`, `classDiagram`). Repository docs MUST NOT use the Obsidian-only `heatmap` or `orbit-folders` blocks except as fenced syntax examples inside documentation about `Diagrams`.
2. Diagrams MUST NOT embed custom colors (`style`, `classDef` with hex/RGB fills, `%%{init}%%`, or `themeVariables`). Only semantic class names supported by `Diagrams` (`accent`, `ok`, `warn`, `crit`, `muted`) MAY be used where standard Mermaid tolerates them, or plain unstyled nodes for universal GitHub rendering.
3. Node identifiers MUST be ASCII alphanumeric/underscore tokens (`core_runtime`, `sync_engine`), with human-readable or CJK text placed inside quoted labels (`core_runtime["Orbit Core"]`).
4. Every Mermaid diagram MUST include `accTitle:` and `accDescr:`, preceded by a framing lead-in sentence and followed by a takeaway sentence.

## 4. Change-to-Document Impact Matrix

Use this matrix to identify every file that MUST update before finishing a code change:

| Change Category | Required Repository Updates | Required Team-Vault Updates (when authorized) |
| --- | --- | --- |
| **Plugin UI control, menu item, view, or workflow** | Affected guide in `docs/human/{en-US,zh-CN}/orbit-collab/`, `Obsidian/<plugin>/README.md` + `README.zh-CN.md`, and `docs/agent/orbit-collab/architecture-and-contracts.md` if behavior contracts changed | Member usage guide for that workflow + refreshed UI screenshots when visual layout changed |
| **Plugin setting or `sync.json` policy behavior** | Affected guide in `docs/human/{en-US,zh-CN}/orbit-collab/`, `Obsidian/<plugin>/README.md` + `README.zh-CN.md`, and `Obsidian/orbit-collab-core/CONTRACT.md` | Member guide or admin guide covering the setting |
| **`agent.mjs` operation, input field, or error code** | `docs/agent/orbit-collab/agent-bridge-reference.md`, `Obsidian/orbit-collab-core/CONTRACT.md`, and `Obsidian/<plugin>/README.md` + `README.zh-CN.md` | Vault collaboration interface reference and agent guides |
| **Shared `orbit-core` / `orbit-collab-core` boundary, bundler, or `app.orbit` capability** | `docs/agent/orbit-collab/architecture-and-contracts.md`, `docs/human/{en-US,zh-CN}/orbit-collab/architecture.md`, `Obsidian/orbit-core/README*.md`, `Obsidian/orbit-collab-core/README*.md` | Suite architecture / the team's suite maintenance guide |
| **New plugin or suite version bump** | `docs/human/{en-US,zh-CN}/orbit-collab/index.md`, root `README.md` + `README.zh-CN.md`, `AGENTS.md`, `docs/releases.md`, `Obsidian/orbit-collab-core/CHANGELOG.md` + `CHANGELOG.zh-CN.md`, and per-plugin `CHANGELOG`s | Member overview, installation/update guide, and changelog announcement |

## 5. Pre-Completion Verification Checklist

Before declaring any documentation or code round complete, run and verify every check below:

1. **Release policy check**: Run `node --test scripts/release-policy.test.mjs` and confirm all assertions pass.
2. **Relative link integrity**: Verify that every relative Markdown link (`[text](path)` and `[text](path#anchor)`) across `README*.md`, `AGENTS.md`, `docs/**/*.md`, and `Obsidian/*/README*.md` resolves to an existing file and heading anchor. Notice in particular `Obsidian/split-explorer/` vs plugin ID `orbit-split-explorer` and `Obsidian/tweet-card/` vs `orbit-tweet-card`!
3. **Bilingual parity check**: Confirm every file in `docs/human/en-US/orbit-collab/` has its counterpart in `docs/human/zh-CN/orbit-collab/` with matching section hierarchy and coverage.
4. **Zero internal vault links**: Confirm zero links point outside the repository to private or team-vault paths.
5. **Whitespace and diff hygiene**: Run `git diff --check` to ensure zero trailing whitespace or conflict markers.
