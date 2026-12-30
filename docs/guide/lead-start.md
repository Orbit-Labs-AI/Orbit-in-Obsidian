# Set up a team space

English | [简体中文](lead-start.zh-CN.md)

This page covers what a maintainer sets up when sharing a vault with a team. For entering an existing team vault and confirming devices, see [Join a team](join.md) and [Your name and your devices](settings.md#your-name-and-your-devices).

## Start team setup

Begin with your own vault, new or in use. A clone of a team’s repository opens as a team space when it contains the team records; for that, go on with [how the vault is shared](#choose-how-the-vault-is-shared). A team that used an earlier Team version cannot switch in place: deleting the maintainer list does not erase it from Git history. To start again, keep the old Git repository as an archive, copy only the notes you want to share into a new Git repository and install Orbit afresh on each computer.

On a computer, open Orbit's settings, go to **General** and press **Set up a team workspace** beside **Personal workspace**. The vault folder has to be the root of a Git repository with a remote. The window says whether Git is ready, and what to do if it isn't.

1. Enter the **Team name** and check **Your name**.
2. Read what the others will see. After the first sync, every member can read the notes, tasks, comments and decisions already in this vault, including what you wrote before. Move what you don’t want to share to a private folder first; folders named `private` (any capitalization), `私有` or `私人` and `Orbit-Ob/private/` stay on this device automatically. Private chats with AlphainO stay private, but vault files and shared records, including their Git history, are readable by the team.
3. Under **Advanced settings**, name an additional private folder if you need one, or leave it blank for none.
4. Press **Set up a team workspace**. Orbit starts anew, and you become the first super administrator. You can then appoint several maintainers.

If the remote already holds a team, clone it and [join that team](join.md) instead. If Orbit cannot verify the vault or its Git history, ask the existing administrator or previous maintainers. If two people set up the same team separately, the roster diverges; the super administrator must resolve it before appointments count.

## Choose how the vault is shared

Team spaces require Git. Obsidian Sync is for personal vaults only. If Obsidian Sync is still connected to that vault, disconnect it in Obsidian's settings first or Git sync stays blocked. Use a computer for a team space: phones and tablets cannot run Git.

On each computer, open Orbit in Obsidian's settings, go to **Sync and backup** and turn on **Git sync**. Orbit keeps its records in `Orbit-Ob/`. Private chats, memories and other private records lie in `Orbit-Ob/private/`, which Orbit excludes from Git on each computer by itself. Before the first upload, [choose which folders stay private](lead-rules.md#protect-files-and-the-top-folders).

## How Orbit recognizes a team space

Orbit opens a vault as a team space when it holds team records. That is the case after you set up a team, clone the team’s Git repository or carry over an earlier Team installation with the switch dialog. Any other vault is a personal workspace. A vault that was copied only in part may lack these records. Open **General** to see **Personal workspace** or **Team workspace** followed by the team name.

## Let people in

1. In a team workspace, open **Identity and devices**, switch to **Members** and press **Copy invitation link**.
2. Send the link to the colleague, together with the address of the Git repository. Who can read the vault is decided by the access to that repository, not by the link.
3. The colleague clones the repository and opens the folder in Obsidian. If asked who is using this device, they choose **Somebody new** and press **Continue**. They press **Start**, open **Identity and devices**, press **Join the team**, enter their name and press **Join the team** again.
4. The colleague opens the link in the same vault and compares codes with you. Confirm only devices you have both checked.

The link carries this vault’s name, your displayed name and this device’s public key. It grants no access, installs nothing and never confirms a device by itself.

Members can be listed before they join: on the **Members** page press **Add a name** (under **More** in a narrow pane). Enter the name and, optionally, a GitHub username, then press **Add**. A name is only for showing and choosing and gives no rights. People who joined themselves change their own names; only that person or a maintainer marks that somebody has left the team, and that mark stops no device.

## Confirm their devices

Every device has its own comparison code. For comparing codes, confirming your own and another person’s devices, and request switches, see [Join a team](join.md#have-your-device-confirmed). A device can ask agents on another device only after both sides confirm each other.

To remove a lost device of yours, open **More** on its row and choose **Remove**. Removal stops requests at once on this device and, after syncing, on your other devices that trust this one; what it wrote stays, and a removal cannot be undone. For another member’s device, a super administrator can choose **Revoke across team**, which stops it on every team device after syncing; another maintainer can only choose **Stop trusting on this device**, which affects this device alone. A vault copy remains on the removed device, so also revoke its access to Obsidian Sync or the Git repository.

## Make groups

Run **Show groups** from the command palette, or open the Members page and choose Groups. Press **New group**, type a name, choose the members under **Who is in it**, and press **Create**. One @ mention of the group name then reaches everyone in the group. The members of a mention stay as they were when it was sent. A group name never stands for a person, and two devices that make the same group while apart make one group.

## Have a second maintainer

In team settings, open **Hand over maintainers**. Only the verified super administrator can appoint or remove maintainers or transfer authority to one of them. Select the **Maintainers** the team should have, choose the **Super administrator** from among them, and press **Update maintainers** (or **Transfer authority** when the administrator changes). The list cannot be empty: keep at least one maintainer. A maintainer cannot appoint another maintainer or empty the list. If the lists differ across devices, the super administrator resolves them before saving.
