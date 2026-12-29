<!-- markdownlint-disable MD033 MD041 -->
<p align="center">
  <a href="https://github.com/Orbit-Labs-AI"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/orbit-o-icon-night.svg"><img src="docs/assets/readme/orbit-o-icon.svg" alt="Orbit Labs" width="46" height="46"></picture></a>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://github.com/Alphainfix/AlphainO"><img src="docs/assets/readme/alphaino-mark.svg" alt="AlphainO" width="46" height="46"></a>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://obsidian.md/"><img src="docs/assets/readme/obsidian-logo-gradient.svg" alt="Obsidian" width="44" height="44"></a>
</p>

<h1 align="center">Orbit in Obsidian</h1>

<p align="center">Track tasks, discuss a passage, and approve the version of a note you want to share.</p>

<p align="center">
  <a href="Obsidian/orbit/manifest.json"><img alt="Development build" src="https://img.shields.io/badge/build-development-5f6b6f?style=flat-square"></a>
  <a href="SUPPORT.md#platform-status"><img alt="Obsidian 1.15+" src="https://img.shields.io/badge/Obsidian-1.15%2B-3f4650?style=flat-square"></a>
  <a href="LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/license-MIT-4f6d7a?style=flat-square"></a>
</p>

English | [简体中文](README.zh-CN.md)

Orbit brings tasks and reviews into your Obsidian vault. You can [organize a project](docs/guide/projects.md), [record a decision](docs/guide/decide.md), or [ask AlphainO](docs/guide/ask-agent.md), the built-in agent, about a passage. One plugin serves both personal and team vaults. Your notes stay in Markdown.

<p align="center">
  <img src="docs/assets/readme/field-guide-task.png" alt="An open task for a field guide chapter, with a due date, a description, and three subtasks" width="480"><br>
  <em>The chapter task tracks separate checks for photos, captions, and dates.</em>
</p>

> Install this development preview only in a new, empty test vault. Keep it separate from real notes and older Orbit plugins.

[Full guide](docs/README.md) · [Platform compatibility](SUPPORT.md#platform-status) · [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md)

## Install in a test vault

Use [Obsidian](https://obsidian.md/) 1.15.0 or later on a computer. The [manifest](Obsidian/orbit/manifest.json) identifies the build. If you have a preview archive, unzip it to get the `orbit` folder. Otherwise, follow the source build instructions below.

<details>
<summary>Build from source with Git and Node.js 22.19.0 or later</summary>

```sh
git clone --branch next --single-branch https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
npm ci --ignore-scripts
npm run build
```

The build writes the plugin files to `Obsidian/orbit/dist/`. Use those files in step 3.

</details>

1. In Obsidian, open the vault menu and choose “Manage vaults”. Next to “Create new vault”, select “Create”. Name it `Orbit test`, choose a location outside your other vaults, and select “Create vault”.
2. In the new vault, open “Settings” and select “Community plugins”. Turn off “Restricted mode” for this test vault. Select the folder icon beside “Installed plugins” to open the plugins folder.
3. Copy the unpacked `orbit` folder there. If you built from source, create `orbit` there and copy the files into it. Check that `main.js`, `manifest.json`, and `styles.css` sit directly inside `Orbit test/.obsidian/plugins/orbit/`.
4. Back in “Community plugins”, select the reload icon beside “Installed plugins”. Enable Orbit in Obsidian and close Settings. When **Orbit is ready** appears, choose a look and select **Start**.

<p align="center">
  <img src="docs/assets/readme/first-start.png" alt="The opening window shows two appearance previews and a Start button at lower right" width="560"><br>
  <em>Choose an appearance now or change it later in Orbit settings.</em>
</p>

If Orbit does not appear, check the [installation paths](docs/install.md) before reloading. The screenshots use a sample vault with the interface in Simplified Chinese. You can [change the interface language](docs/guide/settings.md) without changing your notes.

## Review a field guide caption

A draft caption describes a young bird, but the source does not give its age. Use the following steps to flag the claim, correct it, and approve the result. You need neither sync nor a model account.

Open the command palette with <kbd>Cmd+P</kbd> on macOS or <kbd>Ctrl+P</kbd> on Windows and Linux. Type `Orbit` to find the commands below.

### 1. Create a task

Run **Open the board** and select **New task**. Enter *Check the caption for chapter 3* as the title and select “Create”. Switch to **List** to find the task by title. You can change the due date there or [divide the task into subtasks](docs/guide/tasks.md).

<p align="center">
  <img src="docs/assets/readme/new-task.png" alt="New task dialog with the title field focused, a due date below it, and Create at the bottom" width="482"><br>
  <em>A title is enough to create a task. The description is optional.</em>
</p>

### 2. Comment on the uncertain wording

Create a note called *Winter shorebirds* and write “The bill is already spoon-shaped in young birds.” Select “in young birds” and run **Comment on the selection or the note**. In **Write a comment**, enter “Does the source give an age?” and select **Comment**.

<p align="center">
  <img src="docs/assets/readme/passage-comment.png" alt="A comment about the shape of a young bird’s bill, with the quoted passage directly underneath" width="380"><br>
  <em>The quotation connects the question to the exact words in the note.</em>
</p>

The [comment](docs/guide/comment.md) leaves the note unchanged. Open the thread and select **Resolve** once you have decided to drop the age claim. Replace the sentence in the note with “The photo shows a spoon-shaped bill.”

### 3. Approve the revised note

With the note open in Live Preview or Reading view, run **Submit for review**. Read the revised caption, then select **Approve** on the line above the note.

<p align="center">
  <img src="docs/assets/readme/review-bar.png" alt="The review line above a note, with the Approve button at the right" width="679"><br>
  <em>Approval applies to the version you just read.</em>
</p>

Orbit saves the reviewed text. If you edit the note later, **What changed** lets you [compare it with the approved version](docs/guide/agent-notes.md). Only a person can approve. Return to the [board](docs/guide/board.md), open *Check the caption for chapter 3*, and select **Done** to finish the task.

### 4. Export a copy

Reopen the note and run **Export this note**. Choose PDF for a fixed layout or Word for an editable copy. The preview shows how the note will look in the selected format.

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/assets/readme/export-page.png">
    <img src="docs/assets/readme/export-preview.png" alt="PDF and Word choices above a preview of the illustrated field guide, with PDF selected" width="840">
  </picture><br>
  <em>Switch between PDF and Word above the preview.</em>
</p>

For a PDF you plan to share, open **Links and saving**. Under **Links to other notes**, choose **Text only** to omit addresses that reveal the vault name and note paths.

Check the preview, select **Export**, and choose where to save the file. Your Markdown note stays in the vault. See [Export](docs/guide/export.md) for more options.

## Sync and privacy

Open “Settings”, select Orbit in Obsidian, and open **Sync and backup** to check how this device exchanges changes.

- Personal vault: Leave sync off, use Obsidian Sync, or use Git on a computer. If Obsidian Sync carries changes between devices, use Git for history or backup rather than running a second two-way sync. [Set up your devices](docs/guide/devices.md).
- Team space: Git is required. Obsidian Sync is for personal vaults only. Review the [team setup](docs/team.md) before sharing a vault.

Orbit keeps private records out of team Git sync. That does not encrypt them: copying the whole vault or sharing old Git history may expose them. Check [what stays on your device and what can leave it](docs/privacy.md) before sharing.

## Ask AlphainO about a passage

AlphainO is the built-in agent. To try it, use a sample note whose contents you are willing to send to a model provider. Requests may incur charges.

1. In Orbit settings, open **Agents**, then **Model and accounts**. Select **Connect an account** and follow the [account setup guide](docs/guide/models.md). Use **Choose a model** to select an available model.
2. Select **Read and decide**. Check the provider, destination, paying account, and price before selecting **Agree**. Your provider can receive the question, the paragraph, and nearby text.
3. In a new Live Preview paragraph, type `@` and choose **AlphainO**. Ask “What does this caption say about the bird’s age?” Check the model and account, then select **Ask**. The [answer appears below the paragraph](docs/guide/ask-agent.md).

Orbit stores API keys in the device keychain, outside the vault. Other plugins in the same vault can also read Obsidian’s keychain.

## Help and contributions

- [Report a bug](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=bug_report.yml) with steps that work in a test vault. For a vulnerability or data exposure, follow the [private reporting instructions](.github/SECURITY.md) instead.
- To contribute, read the [contribution guide](CONTRIBUTING.md) and [code of conduct](.github/CODE_OF_CONDUCT.md). The [architecture overview](docs/architecture.md) explains how the modules fit together. Open pull requests against `next`.
- See [governance](GOVERNANCE.md) for how decisions are made and [maintainers](MAINTAINERS.md) for who looks after each area.

## License and credits

Orbit Labs publishes the code and documentation under the [MIT License](LICENSE). See the [attributions](NOTICE.md), [third-party licenses](THIRD_PARTY_NOTICES.md), and [trademark policy](TRADEMARKS.md).

Alphainfix, author of [AlphainO](https://github.com/Alphainfix/AlphainO), created the red panda mascot 美美. The [asset notes](docs/assets/readme/README.md) credit the marks and screenshots. Orbit is independent of Obsidian and is not endorsed by its makers.

<!-- markdownlint-enable MD033 MD041 -->
