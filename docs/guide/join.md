# Join a team

English | [简体中文](join.zh-CN.md)

This page covers what a team workspace adds to [Start with Orbit](start.md), [Make Orbit fit you](settings.md) and [Talk with AlphainO](chat.md).

## Enter the vault

Clone the team’s Git repository on your computer and open the folder in Obsidian. When Orbit opens a vault that already contains team records, it treats the vault as a team workspace automatically without changing your theme. On the first start on your device a window opens once. Its title names the vault, and **Start** closes it. If Orbit asks who is using this device, choose **Somebody new**, check your name and press **Join the team**; after that, have your device confirmed as below. For installing Orbit and how first start behaves, see [The first window](start.md#the-first-window).

## Have your device confirmed

For renaming this device, trusting your own devices, and removing a lost one, see [Your name and your devices](settings.md#your-name-and-your-devices). Each device keeps its list of confirmed and removed devices outside the vault and signs a record inside it. Until a device is confirmed, writing goes on as usual and what you wrote stays, while requests to agents wait.

Open **Open identity and devices** from the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux), or press the prompt in the status bar on a computer. A phone has no status bar, so open **Identity and devices** from Orbit's settings or the menu under an Orbit page title (see [What opens at the start, and what stands around](settings.md#what-opens-at-the-start-and-what-stands-around)).

1. Check the comparison code shown on both devices under **My devices**.
2. On a waiting device that belongs to you, press **It’s mine**. When **Confirm as their device** is offered for another person’s device, press it; otherwise press **Not mine**. A device can ask agents on another device only after both sides confirm each other. To remove a waiting device, open **More** on its row in **Identity and devices** and choose **Remove**. To change whether confirmed devices may ask a local agent, see [Decide what agents may do](agents.md#see-your-agents).

If this device was removed elsewhere, or if a restored backup leaves the records saved by this device older than those already sent, it accepts no requests from other devices and agents show **Paused for other devices**. Press **Confirm this device** to clear the pause; removed devices stay removed, and an agent that was switched off stays off until you allow it again. Under **Removed**, Orbit lists each confirmed device that still lets a removed device in until it syncs; if a peer device has not confirmed this one, it will not stop the removed device by itself, so remove it there too. **Start this device anew** under **Advanced settings** (**Start anew…**, then **Start anew**) gives this device a new code while keeping what you wrote and your device list, and other devices must confirm it again.

Choosing an earlier name on a new key links past bylines only. It does not restore access, private records or drafts. Ask a teammate to compare the new device code before trusting this device again.

Comments, messages and tasks carry the signature of the device that wrote them. A small shield beside one means that Orbit could not confirm which device that was; in an open thread it also says **Unproven**. The words are kept, but they don't count as that member's own. If a teammate wrote on a device that you haven't confirmed yet, open the entry, press **Show the device**, compare the codes and press **Confirm as their device**: the shield goes. If nobody knows the device, ask before you act on what it says.

## What the others see of you

To create a board note, use the button beside the board link on a teammate’s card, then confirm the name. Orbit saves the note in the vault root and shows its path. Open the note from the notice to see the board link and up to 50 open shared tasks. Private tasks stay out of the note. The list is a snapshot; follow the link for the current board.

In AlphainO, choose **New team chat** to start a conversation under your name. **Send to team chat** shares the question and the complete reply from your local AlphainO. Other members can read the exchange, but only you can continue the chat or resolve conflicting copies after syncing. Retrying the same send on another device does not duplicate the question. Team chats travel through Git, so shared text can remain in Git history.

The model receives only the question and earlier exchanges from this chat. **New private chat** keeps notes, attachments and personal instructions separate. Private chats and attachments stay on this device; earlier private chats, model choices, source records and drafts are never copied into a team chat. If you stop a reply or Orbit detects credentials in it, you can copy or discard it on this device, but not add it to the team chat.

Other confirmed devices see this device's name (changed with **Rename**), its comparison code, and the agents under **Agents here** that accept requests. Once another confirmed device allows an agent, that agent appears under **Agents on your other devices**.

The first steps above the guide therefore begin with your own name. The others see it beside your tasks and comments. The step after it opens the sync page, where you see whether your changes reach the others.

For earlier records or records written before this device got a new code, **I wrote that**, **Not me**, and **Take it back** change only the displayed name on those records and give no rights. There is one exception: in a team, when Orbit started this device anew because another copy of the vault used its key, or because the key was lost, the question at the top says **Yes, confirm** instead. That answer also makes the rules you set on this device before apply again, and **Take it back** undoes both.

Every device that syncs the vault holds a copy of the vault's files, so removing a device in Orbit stops agent requests without removing its files. To stop that device from reading or syncing new files, revoke its access in your Obsidian account or GitHub.

## What the team sets, and what stays yours

Settings work as described in [Change a setting](settings.md#change-a-setting). The words at the right of a section's heading say where its changes count: **For the whole team**, **All your devices** or **This device**.

- Team settings show a lock sign to members who are not maintainers and display **This setting counts for the whole team; only a maintainer can change it**.
- When the team sets a suggested value for a personal or device setting that differs from yours, the setting shows the suggested value below its explanation. Press the arrow beside its name to follow the team’s value again.
- When another member changes an open setting, or when you change it on another device, opening the word shows the new value and who changed it.

In a team workspace, opening the file list expands your assigned member folder and folds the others. You can turn this off in the file settings. When no folder is selected or pinned in a pane, Orbit tries your member folder for a new note if it belongs in that pane and you can write there.
