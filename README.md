<!-- markdownlint-disable MD033 MD041 -->
<p align="center">
  <a href="https://github.com/Orbit-Labs-AI"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/orbit-o-icon-night.svg"><img src="docs/assets/readme/orbit-o-icon.svg" alt="Orbit Labs" width="46" height="46"></picture></a>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://github.com/Alphainfix/AlphainO"><img src="docs/assets/readme/alphaino-mark.svg" alt="AlphainO" width="46" height="46"></a>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://obsidian.md/"><img src="docs/assets/readme/obsidian-logo-gradient.svg" alt="Obsidian" width="44" height="44"></a>
</p>

<h1 align="center">Orbit in Obsidian</h1>

<p align="center">Track tasks, discuss passages, and approve the version of a note you want to share.</p>

<p align="center">
  <a href="Obsidian/orbit/manifest.json"><img alt="Development build" src="https://img.shields.io/badge/build-development-5f6b6f?style=flat-square"></a>
  <a href="SUPPORT.md#platform-status"><img alt="Obsidian 1.15+" src="https://img.shields.io/badge/Obsidian-1.15%2B-3f4650?style=flat-square"></a>
  <a href="LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/license-MIT-4f6d7a?style=flat-square"></a>
</p>

English | [简体中文](README.zh-CN.md)

Orbit brings tasks and reviews into your Obsidian vault. You can [organize a project](docs/guide/projects.md), [record a decision](docs/guide/decide.md), or [ask the built-in agent, AlphainO, about a passage](docs/guide/ask-agent.md). One plugin serves both personal and team vaults. Your notes stay in Markdown.

<p align="center">
  <img src="docs/assets/readme/field-guide-task.png" alt="An open task for a field guide chapter, with a due date, a description, and three subtasks" width="480"><br>
  <em>Each subtask covers one check: photos, captions, or dates.</em>
</p>

> This internal development build is for isolated tests only. Use a new, empty vault with made-up notes and read [Update and migrate](docs/update.md) before moving a vault with earlier Orbit plugins. Do not rely on team access controls.

[Full guide](docs/README.md) · [Platform compatibility](SUPPORT.md#platform-status) · [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md)

## Install in a test vault

Use [Obsidian](https://obsidian.md/) 1.15.0 or later on a computer. Check the [release notes](docs/release-notes/0.1.0-dev.24.md) for known issues and the systems tested with this package.

1. In Obsidian, choose “Manage vaults”, create an empty `Orbit Test` outside your other vaults, open it once and quit Obsidian.
2. If [Releases](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases) lists `orbit-installer.zip` for this build, [verify its SHA-256](docs/install.md#what-you-need) against that release’s `SHA256SUMS`. Extract the whole package together and leave the plugin ZIP inside it unopened.
3. Double-click `Install-Orbit.command` on macOS or `Install-Orbit.cmd` on Windows. On Linux, run `bash ./install.sh` in the extracted folder. Check the full path and confirm `Orbit Test` or enter its number. This adds and enables just one plugin, `orbit`.
4. Reopen the vault. Under “Settings → Community plugins”, allow community plugins for this test vault if prompted and check that Orbit in Obsidian is on. Close Settings. If **Orbit is ready** appears, review the settings and select **Start**.

If you have a plugin-only ZIP or a source build, use [manual installation](docs/install.md#manual-installation) instead. For an existing test vault, read [Update and migrate](docs/update.md) first. If you used an earlier Orbit made of several plugins, leave the old plugins enabled, run the installer, and click **Orbit is asleep. Check the switch** in the status bar to switch over; the old records are copied, and the original files stay as they are.

<details>
<summary>Build from source with Git and Node.js 22.19.0 or later</summary>

```sh
git clone --branch next --single-branch https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
npm ci --ignore-scripts
npm run build
```

Copy `main.js`, `manifest.json` and `styles.css` from `Obsidian/orbit/dist/` into `Orbit Test/.obsidian/plugins/orbit/`. Refresh the plugin list and enable Orbit in Obsidian.

</details>

<p align="center">
  <img src="docs/assets/readme/first-start.png" alt="The opening window shows two appearance previews and a Start button in the bottom-right corner" width="560"><br>
  <em>Choose an appearance now or change it later in Orbit settings.</em>
</p>

If Orbit does not appear, check the [installation paths](docs/install.md) before reloading. The screenshots use a sample vault with the interface in Simplified Chinese. You can [change the interface language](docs/guide/settings.md) without modifying your notes.

## Review a field guide caption

A draft caption describes a young bird, but the source does not give its age. Use the following steps to flag the claim, correct it, and approve the result. You do not need sync or a model account.

Open the command palette with <kbd>Cmd+P</kbd> on macOS or <kbd>Ctrl+P</kbd> on Windows and Linux. Type `Orbit` to find the commands below.

### 1. Create a task

Run **Open the board** and select **New task**. Enter *Check the caption for chapter 3* as the title and select **Create**. You can change the due date or [split the task into subtasks](docs/guide/tasks.md).

<p align="center">
  <img src="docs/assets/readme/new-task.png" alt="New task dialog with the title field focused, a due date below it, and Create at the bottom" width="482"><br>
  <em>A title is enough to create a task. The description is optional.</em>
</p>

Switch to **List** to see the task. On a wide board, hover over the magnifying glass to reveal the search box. Click it or press `/` and type “caption” to filter the list. The box stays open while it contains text. Press Escape to clear the search.

<p align="center">
  <img src="docs/assets/readme/board-actions.png" alt="Board toolbar with a magnifying glass to the left of Filter, Display, More, and New task" width="350"><br>
  <em>When the search box is closed, look for the magnifying glass to the left of Filter.</em>
</p>

### 2. Comment on the uncertain wording

In Obsidian’s file explorer, select “New note”. Name it *Winter shorebirds* and write “The bill is already spoon-shaped in young birds.” Select “in young birds” and run **Comment on the selection or the note**. In **Write a comment**, enter “Does the source give an age?” and select **Comment**.

<p align="center">
  <img src="docs/assets/readme/passage-comment.png" alt="A comment about the shape of a young bird’s bill, with the quoted passage directly underneath" width="380"><br>
  <em>The quotation connects the question to the exact words in the note.</em>
</p>

The [comment](docs/guide/comment.md) leaves the note unchanged. Open the thread and select **Resolve** once you decide to remove the age claim. Replace the sentence in the note with “The photo shows a spoon-shaped bill.”

### 3. Approve the revised note

With the note open in Live Preview or Reading view, run **Submit for review**. Read the revised caption, then select **Approve** in the review bar above the note.

<p align="center">
  <img src="docs/assets/readme/review-bar.png" alt="The review bar above a note, with the Approve button on the right" width="679"><br>
  <em>Approval applies to the version you just read.</em>
</p>

Orbit saves the reviewed text. If you edit the note later, **What changed** lets you [compare it with the approved version](docs/guide/agent-notes.md). Only a person can approve a note. Return to the [board](docs/guide/board.md), open *Check the caption for chapter 3*, and select **Done** to finish the task.

### 4. Export a copy

Reopen the note and run **Export this note**. Choose PDF for a fixed layout, Word for an editable document or Markdown for another editor.

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/assets/readme/export-page.png">
    <img src="docs/assets/readme/export-preview.png" alt="PDF and Word choices above a preview of the illustrated field guide, with PDF selected" width="840">
  </picture><br>
  <em>Switch between PDF and Word above the preview.</em>
</p>

If you plan to share the PDF, open **Links and saving**. Under **Links to other notes**, choose **Text only** to omit link addresses that reveal the vault name and note paths.

Check the preview, select **Export**, and choose where to save the file. Your Markdown note stays in the vault. See [Export](docs/guide/export.md) for more options.

## Sync and privacy

In Settings, select Orbit in Obsidian and open **Sync and backup** to see how this device sends and receives changes.

- Personal vault: Leave sync off, use Obsidian Sync, or use Git on a computer. If Obsidian Sync transfers changes between devices, use Git for history or backup rather than running a second two-way sync. See [Set up your devices](docs/guide/devices.md).
- Team space: The [team setup](docs/guide/lead-start.md) requires Git on a computer. Obsidian Sync is for personal vaults only. Team use is not verified for this build.

Team Git excludes the private record folders but does not encrypt them. Copies of the vault and old Git history can expose private information. Read [Privacy and data](docs/privacy.md) before testing.

## Ask AlphainO about a passage

Use only made-up examples, even in private notes. Read the [known issues](docs/release-notes/0.1.0-dev.24.md#known-issues-and-what-is-not-ready-yet) before trying shared work. Model requests may incur charges.

1. In Orbit settings, open **Agents**. Under **Model and accounts**, select **Connect an account** and follow the [account setup guide](docs/guide/models.md). Pick an available model. If the list does not open automatically, select **Choose a model**.
2. If the disclosure does not appear, select **Read and decide**. Check the provider, destination, paying account, and price before selecting **Agree**. The provider may receive your question, surrounding text, and other notes or images AlphainO reads to answer it.
3. In Live Preview, start a paragraph below the caption. Type `@`, choose **AlphainO**, and enter “Does this caption give the bird’s age?” Check the model and account, then select **Ask**. If the first press only shows the terms, check them and select **Ask** again to send. The [answer appears below the paragraph](docs/guide/ask-agent.md).

Orbit stores API keys in the device keychain, outside the vault. Other plugins in the same vault can also read Obsidian’s keychain.

## Help and contributions

- [Report a bug](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=bug_report.yml) with steps to reproduce it in a test vault. For a vulnerability or data exposure, follow the [private reporting instructions](.github/SECURITY.md) instead.
- To contribute, read the [contribution guide](CONTRIBUTING.md) and [code of conduct](.github/CODE_OF_CONDUCT.md). The [architecture overview](docs/architecture.md) explains how the modules fit together. Open pull requests against `next`.
- See [governance](GOVERNANCE.md) for how decisions are made and [maintainers](MAINTAINERS.md) for who maintains each area.

## License and credits

Orbit Labs publishes the code and documentation under the [MIT License](LICENSE). See the [attributions](NOTICE.md), [third-party licenses](THIRD_PARTY_NOTICES.md), and [trademark policy](TRADEMARKS.md).

Alphainfix, author of [AlphainO](https://github.com/Alphainfix/AlphainO), created the red panda mascot 美美. The [asset notes](docs/assets/readme/README.md) credit the marks and screenshots. Orbit is independent of Obsidian and is not endorsed by Obsidian’s developers.

<!-- markdownlint-enable MD033 MD041 -->
