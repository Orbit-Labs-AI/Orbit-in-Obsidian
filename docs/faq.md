# Frequently asked questions

English | [简体中文](faq.zh-CN.md)

Short answers to what people ask before and shortly after they try Orbit. The page behind each link has the details.

## Can I try it in the vault I work in?

Not with this build. `0.1.0-dev.24` is a development build: no team has worked with it day after day yet, not every device has been tried, and a defect that loses data or shows something to the wrong person can't be ruled out. Create a new vault with invented notes ([Install Orbit](install.md)). To see how your own vault would fare, use a complete copy of it, including `.obsidian/`, with sync paused. The release notes list [what does not work yet](release-notes/0.1.0-dev.24.md#known-issues-and-what-is-not-ready-yet).

## What becomes of my notes if I stop using Orbit?

They stay what they are: Markdown files in your vault. Orbit keeps tasks, comments and decisions beside them in the folder `Orbit-Ob/` and writes some of them there as pages that you can read without Orbit, for example `Orbit-Ob/Tasks.md`. Include this folder in your backups and don't edit it by hand. [Uninstall](update.md#uninstall) says what stays when you remove Orbit.

## Is Orbit for one person or for a team?

For both, with the same package. In a personal vault you see only yourself and your agents: no list of members, nobody to assign a task to, no sign-in. A vault that holds the records of a team opens as a team space by itself, and on a computer you can turn your own vault into one. In the settings, **General** → **Workspace** shows which of the two you are in. For teams, begin with [Orbit in Obsidian for a team](team.md).

## What does it cost?

Orbit is free and comes under the [MIT License](../LICENSE). A model provider, Obsidian Sync or GitHub may charge you under their own terms. Before anything goes to a model service for the first time, Orbit shows who receives it, which account pays, what it costs and your monthly limit, and sends it only after you agree. If one of these changes, it asks again.

## Does it work without the internet?

Yes. Notes, tasks, comments, decisions, reviews, search, diagrams and export run on your device, and a freshly installed Orbit does not go online by itself. You need a connection for the models of a provider, for loading or refreshing link cards, for checking a citation online, for GitHub and for sync, and once to download the model for search by meaning. A link card that has been loaded can still be read.

## Which models can answer, and does my subscription work?

You can use an API key of Anthropic, OpenAI, Google, DeepSeek, Moonshot AI, MiniMax, xAI, OpenRouter, Groq or Mistral, or a model server of your own, for example Ollama. On a computer, a subscription to ChatGPT (Codex), GitHub Copilot or Google AI Ultra works as well, if you are signed in to it with [Pi](https://pi.dev). It answers only your own questions on that computer, not scheduled ones, and when its sign-in is missing, Orbit says so and does not switch to a key that costs money. AlphainO can't use a Claude subscription, because Anthropic does not allow other programs to sign in with one. See [Choose models and limit the cost](guide/models.md).

## Should I use Obsidian Sync or Git?

On your own, use Obsidian Sync if a phone or tablet is among your devices, and Git if you only use computers and want a full history. Only one of them may carry changes in both directions. Beside Obsidian Sync, **Live backup with Git** can still save copies and keep the history. Obsidian Sync has to be allowed to carry other file types, or tasks and comments stay behind; Orbit checks this and offers to turn it on. A team space needs Git, and Obsidian Sync has to be disconnected from that vault. See [Keep your computers in step](guide/devices.md).

## Who can see my private notes?

Git sync leaves out every folder named `private`, `私有` or `私人` and the private records of Orbit. In a team that uses Git, Orbit writes private records only on a computer, and only when it can prove that Git leaves them out. Obsidian Sync does carry private folders to your own other devices, unless you exclude them there. What Git has already sent stays in the history of the remote repository. Private means kept apart, not encrypted: whoever can read the files on your computer can read it, even without Orbit. See [Privacy and data](privacy.md#private-work-in-a-team-that-uses-git).

## Does Orbit report how I use it?

Not unless you turn it on. What you build from source with default `npm run build` and community builds contain nothing that sends usage data. Direct GitHub release packages are built with `--usage` targeting https://pulse.fhxgs.cc/v1/days, and stay off by default (`telemetry.send` is `false`) until the first-run notice has shown it and you turn on **Send usage data** under Settings → Orbit in Obsidian → **Maintenance**. See [Usage data](privacy.md#usage-data).

## What can an agent never do?

An agent can't approve a review or send it back, vote or close a vote, erase something for good, publish a note on GitHub, or agree in your place that content goes to a model service, and it can't confirm a mass deletion that arrives through Git. It can prepare such things: submit a note for review, or draft a plan that you then approve. See [Decide what agents may do](guide/agents.md).

## Can Claude Code or Codex work with my vault?

Yes, on a computer. In Orbit's settings, open **Agents**, expand **Advanced settings**, and press **Connect** under **Other programs**; Orbit then shows the command that sets the program up. Each program gets a key of its own that works only on this computer; its calls pass the same permission checks as everything else, and **Disconnect** ends its access at once. The [tutorial](wiki/tutorials.md#6-connecting-and-disconnecting-an-outside-agent) shows it step by step, and [Calling Orbit from agents and scripts](wiki/api-operations-index.md) explains the interface.

## Which devices does it run on?

On computers, iPhones and iPads with Obsidian `1.15.0` or later. Git, search by meaning, model servers of your own and a PDF made from several notes need a computer. [Platform status](../SUPPORT.md#platform-status) says how well each system has been tested; [What works where](reference/platforms.md) compares them feature by feature.

## I have the earlier Team or Personal plugins. What now?

There is only one plugin now, `orbit`, and it contains what the ten Team plugins and the eight Personal plugins did. While one of the old plugins is on, Orbit sleeps and shows you how to switch. The old plugins, their settings and their records stay as a backup. See [Moving from earlier multi-plugin setups](update.md#moving-from-earlier-multi-plugin-setups).

## How do I remove Orbit completely?

The installer removes the plugin and leaves your notes and records. Keys and what Orbit keeps outside the vault have to be deleted separately; [Delete keys and records too](update.md#delete-keys-and-records-too) gives the steps.
