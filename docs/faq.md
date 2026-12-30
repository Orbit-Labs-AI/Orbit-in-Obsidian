# Frequently asked questions

English | [简体中文](faq.zh-CN.md)

Short answers to questions people ask about the unified plugin. Every link points to a page checked against the current codebase.

## What happened to the Team and Personal editions?

They are replaced by one plugin, Orbit in Obsidian (plugin ID `orbit`, source package `Obsidian/orbit/`). There are no separate Team and Personal packages any more. Features that only the Personal edition shipped, such as richer PDF layout options and note history without Git, are modules in the same plugin. Notes stay in Markdown, and Orbit's structured records live under `Orbit-Ob/`.

## Does Orbit work alone without showing colleagues, and how does it know I am on a team?

Yes, in a personal workspace Orbit shows no colleague roster, assignment, or sign-in prompts. Whether a vault is a personal workspace or a team workspace is recognized from the records in the vault, not set by a package switch; the **Workspace** row under **General** settings shows who the vault is for. On a computer, a personal vault can be turned into a team workspace there. If you open a vault that already holds team records, Orbit treats it as a team workspace automatically. If you work alone with agents, you and your agents are your identities.

## Are my notes locked in a proprietary format?

No. Notes remain ordinary Markdown files, and earlier `orbit-decision` and `orbit-choice` blocks keep rendering without being rewritten. Orbit stores its own event records as JSON lines in `Orbit-Ob/log/` inside the vault and writes derived human-readable copies such as `Orbit-Ob/Tasks.md`. Keep `Orbit-Ob/` in your backups and do not edit its internal files by hand. Private work in a shared workspace and device keys can live in local IndexedDB (`orbit:profile`) outside the vault folder; see [Privacy](privacy.md#what-is-stored-where).

## Can I install the current preview in my main vault today?

No. Use a new, empty test vault with made-up notes, and rehearse migration only on a complete disposable copy of your vault (including `.obsidian/`) with sync paused. `0.1.0-dev.24` is a development build: no final release package has been selected, hosted CI runs inspected on 2026-12-30 were skipped, and real data-loss, permissions, and narrow-layout risks remain open. Read [Known issues](release-notes/0.1.0-dev.24.md#known-issues-and-what-is-not-ready-yet) before testing.

## How do I move from the 10-plugin Team suite or the 8-plugin Personal suite?

Do the plugin switch and record import on a computer; phones and tablets do not rewrite the plugin list.

1. Keep the old plugin folders installed and keep the active plugin list local to each computer. While an earlier Orbit plugin is on, Orbit stays asleep (`obsidian-git` alone does not put it to sleep).
2. Click **Orbit is asleep. Check the switch** in the status bar to open **Switch Orbit plugins**, check **Details**, and click **Switch and reload** once preflight is clear.
3. After Obsidian reloads with Orbit awake, run **Review legacy plugins**, choose **Check only** to inspect counts, and then click **Import records**.
4. For unsent local drafts, click **Import old drafts on this device**. Original plugin files, settings, and drafts stay in place as backups, and Orbit backs up `community-plugins.json` and `hotkeys.json` before replacing them.

Full steps are in [Update and migrate](update.md) and [Come from an earlier Orbit](guide/earlier.md).

## Is Orbit open source, and what does it cost?

Orbit in Obsidian is free software under the [MIT License](../LICENSE). Model requests to hosted providers, GitHub usage beyond plan limits, or paid sync services can cost money under those providers' terms. Before any prompt is sent, Orbit shows which provider and account receive it, the price estimate, and your monthly limit, and requires your agreement.

## Can I use a Claude, ChatGPT, or Google AI Ultra subscription for AlphainO?

ChatGPT (Codex), GitHub Copilot and Google AI Ultra: yes, on a computer, through your own [Pi](https://pi.dev). Add a Pi profile under **Other agent programs**, sign in with Pi's own command, press **Connect**, and pick one of its models under **Choose a model**, where they form a group of their own. AlphainO then answers your own questions on this computer with that subscription. Questions from other members never use it. A Claude subscription doesn't work, because Anthropic does not allow other programs to sign in with one. On phones and tablets AlphainO needs an API key.

The same profile (tested with Pi 1.12) also answers when you address `@Pi`. Its sign-in stays in a directory outside your vault; Orbit starts Pi and never reads or stores the token. When Pi is signed out, Orbit says so and never falls back to spending an API key. Details are in [Choose models and limit the cost](guide/models.md).

## Does Orbit work offline?

Yes. Notes, tasks, comments, decisions, review comparisons without Git, keyword search, local diagrams, and PDF, Word, and Markdown layout run locally. Network calls and child processes are kept optional until a feature that needs them is enabled. Cached link cards remain readable offline, and Offline mode on link cards stops automatic card fetches on this device while still letting you load one card on an explicit press. Remote model calls, online card refreshes, GitHub data, and Git remote sync need network.

## Should I use Obsidian Sync or Git, and can I use both?

In a personal workspace, choose one carrier for two-way file changes: Obsidian Sync, Git sync (`sync.git`), or neither. If Obsidian Sync carries your vault, keep Git sync off; you can turn on **Live backup with Git** (`git.backup`, off by default on desktop) beside it so Git saves one-way snapshots and supplies note history without competing with Obsidian Sync for two-way sync.

With Obsidian Sync, Orbit checks two native settings and offers to turn them on only with your consent: Sync all other types (`obsidian-sync.enable-other-types`, so `.jsonl` event logs arrive with your notes) and **Save a separate copy on conflict** (`obsidian-sync.enable-conflict-copies`, so conflicts do not auto-merge record logs). Both operations refuse to run for an agent. Check Obsidian Sync's excluded folders on every device too.

In a team workspace, team sync requires Git on a computer and a shared Git remote; disconnect Obsidian Sync from that vault before Git sync will run. To found a team, press **Set up a team workspace** under **General** settings on a computer. A vault that already holds the records of a team opens as a team space by itself. See [Keep your computers in step](guide/devices.md) and [Set up a team space](guide/lead-start.md).

## What happens to private files when I use Git or join a team?

In personal Obsidian Sync, private folders travel to your other devices unless you exclude them in Obsidian Sync settings. Git sync skips folders named `private`, `私有`, or `私人` at any depth as well as `Orbit-Ob/private/` and `Orbit/private/`. In a Git team, Orbit writes private records only if it can prove both private folders are ignored, untracked, and absent from all commit and reflog history (full clone required). Files pushed before being excluded remain in remote Git history. Full rules are in [Team Git exclusion and sharing boundaries](privacy.md#team-git-exclusion-and-sharing-boundaries).

## Does Orbit send usage data?

Builds produced by the documented `npm run build` command (and by the repository's release and package workflows, which pass no `--usage` flag) contain no usage-data sender, setting, or upload address at all; `npm run check:public` verifies their absence from the bundle.

A custom direct build compiled with `--usage` includes the sender, but `telemetry.send` (**Send usage data**) defaults to **off**. Nothing is counted before the first-start page has disclosed the setting and you turn it on. Turning it off stops sending immediately and clears unsent counts. In builds that include the module, **Maintenance** → **See what was sent** (or `telemetry.list-messages`) shows the exact JSON bodies word for word. In current source the receiver constant is loopback `http://127.0.0.1:8411`, and the owner's target receiver policy is still to be reconciled before public release; details are in [Usage data](privacy.md#usage-data).

## Which platforms are supported today?

The minimum version is Obsidian `1.15.0` on desktop, and `manifest.json` declares mobile compatibility (`isDesktopOnly` is false). macOS is the main development and local app-test host. Windows and Linux run desktop builds, but complete release-package verification on them is not finished. iPhone and iPad have mobile layouts and feature adaptations, with Git, local model servers, vector search models, and multi-note PDF export kept on computers; physical-device verification with a release package is still pending. Android development is paused. See [Platform status](../SUPPORT.md#platform-status) and [Verification status](release-notes/0.1.0-dev.24.md#verification-status).

## Can an agent approve a review, cast a binding vote, or grant permission to send my notes to a model?

No. Approving or requesting changes on a review, reopening a standing approval, and overriding an approval belong to people only (`review.people-decide`). Granting model-sending consent (`model.create-consent`) is restricted to a person (`agent: "never"`). Confirming a mass deletion over Git also requires a person in the dialog for the exact reviewed versions, and agents cannot approve a batch. Agents can submit a note for review, mark a revised note ready for another round, draft a plan for your approval, and withdraw model consent on request. In a review with **Sign-off seats**, the round's submitter, the person whose agent submitted it and agents fill no seat.

## How do Claude Code, Codex, or another external agent connect through MCP?

On a computer, open Orbit settings under **Agents** → **Other programs** and connect a program with **Connect a program**. Each connection gets its own named credential. The local MCP endpoint listens only on `127.0.0.1`, accepts only `POST` requests to `/mcp` with a valid `Authorization: Bearer` token, rejects browser origins and foreign host headers, and caps request bodies at 1 MiB. External programs see only the three tools `help`, `read`, and `change`, and every call still passes Orbit's operation permissions, revision checks, and plan approval window. Disconnect the program in the same settings page to revoke its access immediately. Phones and tablets do not host MCP; see [Module reference](reference/tool.md) and [API index](wiki/api-operations-index.md).

## Where are the guides for the former plugins?

Active guides for using the unified plugin live in [docs/README.md](README.md), [guide/](guide/start.md), [reference/](reference/README.md), and [wiki/](wiki/README.md). The older multi-plugin member guides and agent contracts under `docs/human/` and `docs/agent/orbit-collab/` are archived under `docs/archive/legacy-dev23/`, indexed by `docs/archive/README.md`, with the old retired plugin folders marked archived beside `Obsidian/orbit/`. Do not follow legacy setup instructions on the unified plugin.

## How do I uninstall Orbit or clean up test credentials completely?

To remove only the plugin from a test vault while keeping notes and `Orbit-Ob/` records:

1. Open Orbit's model settings (**Agents** → **Model and accounts**) and press **Remove** on each connected account, confirming in the dialog. This deletes the stored key from this device's key storage. If key storage refuses deletion, the row stays **Being removed** with **Try removing again** until the key is gone.
2. Disable Orbit in Obsidian **Settings** → Community plugins, then quit Obsidian completely.
3. Delete `<vault>/.obsidian/plugins/orbit/`. Your Markdown notes and `Orbit-Ob/` are untouched; delete `Orbit-Ob/` separately only if you also want the test records gone.

Deleting the plugin folder alone does not clear secrets in `app.secretStorage`, and it does not clear device identity or local private data in IndexedDB (`orbit:profile`) on this computer. Deleting a disposable test vault folder removes that vault's files; Obsidian's per-profile local IndexedDB data is only removed if you clear Obsidian's local storage for the application profile. Also revoke API keys on the provider's website if they were used outside disposable tests.
