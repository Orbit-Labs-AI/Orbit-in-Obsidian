# Set up a team space

English | [简体中文](lead-start.zh-CN.md)

This page covers what a maintainer sets up when sharing a vault with a team. For entering an existing team vault and confirming devices, see [Join a team](join.md) and [Your name and your devices](settings.md#your-name-and-your-devices).

Begin with your own vault, new or in use. A clone of a team's repository and a vault from an earlier Team version open as team spaces by themselves; for those, go on with [how the vault is shared](#choose-how-the-vault-is-shared).

## Start team setup

On a computer, open Orbit's settings, go to **General** and press **Set up a team workspace** in the **Workspace** row. The vault folder has to be the root of a Git repository with a remote. The window says whether Git is ready, and what to do if it isn't.

1. Enter the **Team name** and check **Your name**.
2. Read what the others will see. After the first sync, every member can read the notes, tasks, comments and decisions that are already in this vault, including what you wrote before. Move what you don't want to share to `Private/` first. Your chats with AlphainO are not shared.
3. Under **Advanced settings**, name an additional private folder if you need one, or leave it blank for none.
4. Press **Set up a team workspace**. Orbit starts anew, and you become the first super administrator. You can then appoint several maintainers.

If the remote already holds a team, clone it and [join that team](join.md) instead. If a list of maintainers already exists, or Orbit cannot verify the vault or its Git history, ask the existing administrator or previous maintainers. Do not start independently on two devices: conflicting appointments suspend both claims.

## Choose how the vault is shared

Team spaces require Git. Obsidian Sync is for personal vaults only. If Obsidian Sync is still connected to that vault, disconnect it in Obsidian's settings first or Git sync stays blocked. Use a computer for a team space: phones and tablets cannot run Git.

On each computer, open Orbit in Obsidian's settings, go to **Sync and backup** and turn on **Git sync**. Orbit keeps its records in `Orbit-Ob/`. Private chats, memories and other private records lie in `Orbit-Ob/private/`, which Orbit excludes from Git on each computer by itself. Before the first upload, [choose which folders stay private](lead-rules.md#protect-files-and-the-top-folders).

## Make the space

Orbit decides whether a vault is a personal workspace or a team space from the records it holds. Setting up a team writes the first of them. A vault that already carries team records opens as a team space, for example one cloned from the team’s Git repository or carried over from an earlier Team installation with the switch dialog. A vault without them is a personal workspace. Under **General** settings, the **Workspace** row shows which kind Orbit recognized.

## Let people in

An invitation is no key: the way the vault is shared decides who can read. In a team workspace, open **Identity and devices** and switch to **Members**; there, press **Copy invitation link** and send it to the colleague, together with the address of the Git repository. The colleague clones the repository, opens the folder in Obsidian, chooses **Somebody new** and presses **Join the team**. The link carries this vault’s name, your displayed name and this device’s public key; it grants no access. The colleague opens it in the same vault, compares codes with you, and confirms only devices they have checked. Opening the link never confirms a device by itself.

Members can be listed before they join: on the Members page press **Add a name**, type a name and optionally a GitHub username. A name is only for showing and choosing and gives no rights. People who joined themselves change their own names; only that person or a maintainer marks that somebody has left the team, and that mark stops no device.

## Confirm their devices

Every device has a comparison code taken from the records it signed. Open **Identity and devices**, look under **My devices**, and compare the code with what the other device shows. When Orbit asks whether a waiting device belongs to you, press **It’s mine**; for another person’s device, check the codes and press **Confirm as their device** (or **Not mine**). A device can ask agents on another device only after both sides confirm each other.

Under **Agents here**, press **Allow requests** to let confirmed devices ask an agent on this device, and **Stop answering** to pause it. To remove a lost device, open **More** on its row and choose **Remove**. A removal stops requests at once here and, after syncing, on your other devices that trust this one; what it wrote stays, and a removal cannot be undone. A vault copy remains on the removed device, so also revoke its access to Obsidian Sync or the Git repository.

## Make groups

Run **Show groups** from the command palette, or open the Members page and choose Groups. Press **New group**, type a name, choose the members under **Who is in it**, and press **Create**. One @ mention of the group name then reaches everyone in the group. The members of a mention stay as they were when it was sent. A group name never stands for a person, and two devices that make the same group while apart make one group.

## Have a second maintainer

In team settings, open **Hand over maintainers**. Only the verified super administrator can appoint or remove maintainers or transfer authority to one of them. Select the **Maintainers** the team should have, choose the **Super administrator** from among them, and press **Update maintainers** (or **Transfer authority** when the administrator changes). The list cannot be empty: keep at least one maintainer. A maintainer cannot appoint another maintainer or empty the list. If the lists differ across devices, the super administrator resolves them before saving.
