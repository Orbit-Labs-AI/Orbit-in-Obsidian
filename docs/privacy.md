# Privacy and data in Orbit in Obsidian

English | [简体中文](privacy.zh-CN.md)

Orbit has no account and no server of its own. Your notes, and what Orbit records about them, lie in your vault and on your devices. Something leaves a device only in one of these ways. You switch on each of them yourself; only the check of a new version can also run by itself:

| What leaves | Who receives it | Since when | How to stop it |
| --- | --- | --- | --- |
| Notes, attachments and shared records | Your other devices and, in a team, its members, through Obsidian Sync or your Git remote | Since you set up sync or backup | Turn it off under **Sync and backup** |
| Your question and the passages that are read to answer it | The model service you chose, or your own model server | After you have agreed for this account, model and price | Press **Stop sending** |
| The address of a link | The website behind it | Since you allowed link cards to go online, or when you press a card to load it | Turn off **Fetch link cards online** |
| The number or title of a work that you look up or check | Crossref, DataCite, Europe PMC or Open Library | Since you turned on **Online reference lookup** | Turn it off again |
| Issues, comments and notes that you publish | GitHub | Since you connected an account | Disconnect the account |
| What a connected program asks for | That program and the model it uses | Since you connected it | Disconnect the program |
| Only the request itself, no content | GitHub and Hugging Face | When you download the model for search or press **Check for updates**, and when newer program files of Orbit arrive in the vault while it runs: Orbit then fetches the checksums of that release to verify them | Don't start the download; the check of new files cannot be turned off |

The released packages send [no usage data](#usage-data).

## What is stored where

| Data | Where it lies | Where it goes |
| --- | --- | --- |
| Notes and attachments | As ordinary files in the vault | With Obsidian Sync or Git, as you choose |
| Tasks, comments, decisions, reviews and shared settings | In the vault under `Orbit-Ob/log/`, with readable copies such as `Orbit-Ob/Tasks.md` | With the notes |
| Private records in a personal vault | In the vault under `Orbit-Ob/private/` | To your own other devices, if your sync carries this folder |
| Private records in a team that uses Git | In the same folder on the computer where they were written | Nowhere |
| Private records in a vault that is shared in another way | Outside the vault, in the local storage of Obsidian | Nowhere |
| Device identity, keys of confirmed devices, drafts | In the local storage of Obsidian (`orbit:profile` in IndexedDB) | Nowhere |
| API keys | In Obsidian's secret storage | Only to the provider they belong to |
| Model accounts, your consents, cost records | On this device | Nowhere |
| Sign-in of a subscription in Pi | In Pi's own folder outside the vault | Stays with Pi; Orbit never reads it |
| Earlier versions of files that sync has replaced | On this device for 30 days, at most 512 MiB or 20,000 versions | Nowhere |

Four things follow from this:

- Private means kept apart, not encrypted. Whoever can read the files on your computer can read `Orbit-Ob/private/`, even without Orbit.
- The local storage of Obsidian is no backup. It does not come along when you copy or clone the vault, and it is gone when you clear Obsidian's data, use a cleaning tool or move to another user account. If you then choose your earlier name again, your past work carries your name, but private records, keys and drafts don't come back.
- The secret storage belongs to Obsidian, so other plugins in the same vault can read it too. Removing a key in Orbit deletes it from this device only. If somebody else may have seen it, revoke it on the website of the provider.
- Don't edit, rename or delete files under `Orbit-Ob/` by hand.

## Private work in a team that uses Git

Git sync leaves out every folder named `private` (in capital or small letters), `私有` or `私人`, at any depth, and Orbit's own folders `Orbit-Ob/private/` and `Orbit/private/`. It also leaves out whatever has a name that begins with a dot, files that Git ignores, files above 50 MB, and files converted by Git LFS or a Git filter.

Another Git program on the same computer could still commit a private folder. Before Orbit writes a private record in the vault of a team, it therefore has Git confirm four things:

1. Git ignores both of Orbit's private folders, by a rule that names them.
2. Git tracks no file in them.
3. The clone has the complete history.
4. No commit and no reflog entry has ever touched them.

If only the rule is missing, Orbit adds it to `.git/info/exclude` on this computer, a file that Git never shares, and checks again. If anything else is wrong, Orbit writes nothing private and says so. A phone or tablet cannot ask Git, so nothing private is written there in such a team. [Troubleshooting](troubleshooting.md#private-content-is-refused-or-has-moved) says what you can do.

When Git also backs up the vault or shares settings of Obsidian, Orbit keeps a block in `.gitignore` between `# BEGIN Orbit Sync: shared Obsidian files` and `# END Orbit Sync`. It leaves out the private folders and most of `.obsidian/`; only the named settings files, the program files of enabled plugins, the active theme and enabled CSS snippets pass. Never ignore the whole of `Orbit-Ob/`, because the shared records in `Orbit-Ob/log/` have to travel.

**Sort Git-ignored files** is on by default on a computer in such a team. During sync it moves files that Git ignores into the private folder, under the same path. If you move a shared file into a private folder yourself, the others lose it and you keep it; what was already sent stays in the history.

A change that touches private and shared records at once is refused as a whole. An agent whose answer others will see cannot read private files, and a program without the right to them does not even learn their names.

## What goes to a model service

Before the first request, **Who receives what you ask** shows the provider, the model, the address, the account that pays, the price per million tokens (or that it is unknown) and your limits. For Google it adds that Google may use what is sent on its free tier to improve its products, because Orbit cannot see which tier a key belongs to. Nothing is sent until you press **Agree**.

- Only a person can agree. An agent can neither agree nor choose who pays, but it can withdraw a consent.
- A consent holds for one purpose (answers, search or ranking), one account and one model. When the address, the key, the model, the price or a limit changes, Orbit asks you again.
- **Stop sending** takes effect at once and also breaks off a request that is under way.
- Orbit checks each request before it leaves. Where the service offers it, the request says that it must not be stored. Pictures are sent as content; a request that would make the provider fetch a picture or document from an address is not sent.
- Checking a model server of your own only asks for its list of models and sends no text.

The model for search by meaning runs on your computer. Orbit downloads it, and llama.cpp where that is missing, only after you have accepted the licence and the size, and keeps both outside the vault. If you choose Google or a server of your own for search instead, passages of your notes go there, and Orbit asks for a separate consent. [Choose models and limit the cost](guide/models.md) explains accounts, subscriptions and limits.

## What a connected program can do

Claude Code, Codex and other programs that you connect on a computer under **Agents**, in **Advanced settings** → **Other programs**, each get a key of their own. Orbit listens only on this computer (`127.0.0.1`) and refuses requests from web pages. The calls pass the same permissions as everything else. What you have to decide opens a window in Orbit; a yes in the chat of the program does not count. When you disconnect a program, its key stops working at once. On phones and tablets no program can connect. [Calling Orbit from agents and scripts](wiki/api-operations-index.md) has the technical limits.

Two things are out of Orbit's hands: what the program passes on to its own model, and files that it opens on your disk without asking Orbit.

## What deleting and removing leave behind

Deleting or archiving a record hides it. The words stay in the log, in the versions kept for 30 days and in the history of Git. **Erase for good…** removes a record from Orbit's own files and says beforehand which copies it cannot reach; the release notes name [its limits](release-notes/0.1.0-dev.24.md#known-issues-and-what-is-not-ready-yet).

When you remove a person or a device in Orbit, its requests to your agents stop after the next sync. The copy of the vault on that device stays, and so does its access to the repository or to Obsidian Sync: withdraw that on GitHub or in Obsidian, and change shared passwords.

Before you turn an existing vault into a team space, look into its past. Everybody who gets the repository also gets its history, with private folders that were committed at some time.

## Usage data

The released packages contain nothing that sends usage data: no sender, no switch and no address. The same holds for what you build with `npm run build`, and `npm run check:public` checks it.

Only somebody who builds with `--usage` gets a version that can send, and there it is off. Nothing is counted before the first window has told you about it and you have turned on **Send usage data** yourself; an agent has to ask you. In the current source the receiver is `http://127.0.0.1:8411`, which is the same computer, so no message can reach anybody else. Turning it off stops a transfer under way and deletes what has not been sent. **Maintenance** → **See what was sent** shows every message word for word.

### What a message contains

A message covers one day (UTC) and one version on one device. It holds no names, paths, addresses or text of notes.

| Field | Meaning |
| --- | --- |
| `v` | Number of the format, `1` |
| `id` | Random number of 128 bits, new for each message, so that messages cannot be linked |
| `day` | The day |
| `version` | Version of Orbit |
| `app` | Version of Obsidian without its last part |
| `system` | `mac`, `windows`, `linux`, `ios`, `android` or `other` |
| `workspace` | `solo` or `team` |
| `carrier` | `none`, `git` or `obsidian-sync` |
| `notes` | Size class of the vault from `0` to `4`, beginning at 0, 100, 1,000, 10,000 and 100,000 notes |
| `first` | Whether this is the first message of the device in this `day`, `week` or `month` |
| `uses` | For each operation, and for `person`, `agent` or `itself`: how often it ran in under 0.1, under 1, under 10 and more seconds, up to 4 frequent refusal codes, and whether it is new this month |
| `errors` | Up to 20 unexpected errors: the operation or module (`in`), one of 12 kinds (`kind`), up to 8 places in Orbit's own program as `line:column` (`at`), how often (`times`) and whether it is new (`fresh`) |

Counts are given as classes that begin at 0, 1, 2, 6, 21 and 101. A message has at most 65,536 bytes.

### When it is sent and how long it is kept

- A day is sent after it has ended, at a random time within 1 hour, when the device is online. After a failure Orbit tries again after 1, 4, 16 and then every 24 hours, and gives up after 14 days.
- The answer `204` means received. After `400` or `413` the message is not sent again, and after `410` this version stops sending for good. A redirect to another address is not followed.
- Your device keeps settled messages for 30 days so that you can read them, and the list covers at most 90 days.

## Check it yourself

| Matter | Source under `Obsidian/orbit/` |
| --- | --- |
| Proof that Git leaves out private folders | `src/platform/desktop/git/private.ts` |
| Versions kept on this device | `src/platform/host/versions.ts` |
| Keys | `src/platform/services/secrets.ts` |
| Consent, and what may leave for a model service | `src/platform/services/access.ts`, `src/shared/model/routes.ts` |
| Connected programs | `src/modules/tool/outside/index.ts` |
| Usage data, and the check that a package has none | `src/shared/usage.ts`, `scripts/distribution.ts` |
