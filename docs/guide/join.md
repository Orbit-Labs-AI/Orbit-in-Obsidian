# Join a team

English | [简体中文](join.zh-CN.md)

This page covers what a team workspace adds to [Start with Orbit](start.md), [Make Orbit fit you](settings.md) and [Talk with AlphainO](chat.md).

## Enter the vault

1. Clone the team’s Git repository on your computer and open the folder in Obsidian. Orbit recognizes the team records and opens the vault as a team workspace. Your theme stays as it is.
2. If Orbit asks who is using this device, choose **Somebody new** and press **Continue**. When the welcome window appears, press **Start**.
3. Run **Open identity and devices**. Beside **My name in this team**, press **Join the team**, enter your name and press **Join the team** again.
4. Confirm the inviter’s device first, as described below. In Orbit settings, open **Sync and backup** and [turn on Git sync](lead-start.md#choose-how-the-vault-is-shared). After both computers have synced, ask the inviter to confirm your device.

For installing Orbit, see [Start with Orbit](start.md#install-orbit).

## Have your device confirmed

Until a device is confirmed, you can write as usual and everything you write stays, but requests to agents wait. Each device keeps its own list of confirmed and removed devices outside the vault. For renaming this device, trusting your own devices and removing a lost one, see [Your name and your devices](settings.md#your-name-and-your-devices).

Run **Open identity and devices** from the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux), or press the status bar prompt. On a phone, open **Identity and devices** in Orbit settings and press **Manage** beside **Names and device checks**. You can also use the menu under an Orbit page title (see [What opens at the start, and what stands around](settings.md#what-opens-at-the-start-and-what-stands-around)).

1. Ask the other person to expand **Advanced settings** and read the code under **Local diagnostics**. On your device, open **Check devices** and compare the code beside their device with the one they read to you.
2. If the codes match, select that device. For a colleague’s device, press the confirmation button that shows their name or device name. Choose **Confirm as my devices** only for your own devices. If the codes differ, leave the device unconfirmed.

Under **My devices**, you can also use **It’s mine** for your own device or **Confirm as their device** for a colleague’s when offered. If a device listed as yours isn’t yours, choose **Not mine**. To remove a waiting device, open **More** on its row and choose **Remove**.

A device can ask agents on another device only after both sides confirm each other. To change whether confirmed devices may ask a local agent, see [Decide what agents may do](agents.md#see-your-agents).

If this device was removed elsewhere, or if a restored backup leaves its records older than those already sent, its agents show **Paused for other devices** and accept no requests. Press **Confirm this device** to end the pause. Removed devices stay removed, and an agent that was switched off stays off until you allow it again.

Under **Removed**, Orbit lists the confirmed devices that still let a removed device in; they stop once they have synced. A device that has not confirmed this one doesn’t stop by itself, so remove the lost device there too.

To give this device a new code, choose **Start this device anew** under **Advanced settings**, press **Start anew…** and then **Start anew**. What you wrote and your device list stay, but the other devices must confirm it again. If you choose an earlier name, only your past bylines are linked to it. Access, private records and drafts are not restored. Ask a teammate to compare the new code before trusting this device again.

Comments, messages and tasks carry the signature of the device that wrote them. A small shield beside one means that Orbit could not confirm which device that was; in an open thread it also says **Unproven**. The words are kept, but they don't count as that member's own. If a teammate wrote on a device that you haven't confirmed yet, open the entry, press **Show the device**, compare the codes and press **Confirm as their device**: the shield goes. If nobody knows the device, ask before you act on what it says.

## What the others see of you

The others see your name beside your tasks and comments. That is why the first steps in the guide begin with it. The step after it opens the sync page, where you see whether your changes reach the others.

Other confirmed devices see this device's name (changed with **Rename**), its comparison code, and the agents under **Agents here** that accept requests. Once another confirmed device allows an agent, that agent appears under **Agents on your other devices**.

To see what somebody is working on, use the button beside the board link on a teammate’s card. Orbit creates a note in the vault root with the board link and up to 50 open shared tasks, and shows its path. Private tasks stay out. The list is a snapshot; follow the link for the current board.

In AlphainO, choose **New team chat** to start a conversation under your name. **Send to team chat** shares the question and the complete reply from your local AlphainO. Other members can read the exchange, but only you can continue the chat or resolve conflicting copies after syncing. The model receives only the question and earlier exchanges from this chat. Team chats travel through Git, so shared text can remain in Git history.

To use notes, attachments and personal instructions, choose **New private chat**. Private chats and attachments stay on this device, and nothing from them is copied into a team chat. If you stop a reply or Orbit detects credentials in it, you can copy or discard it on this device, but not add it to the team chat.

For earlier records or records written before this device got a new code, **I wrote that**, **Not me**, and **Take it back** change only the displayed name on those records and give no rights. There is one exception: in a team, when Orbit started this device anew because another copy of the vault used its key, or because the key was lost, the question at the top says **Yes, confirm** instead. That answer also makes the rules you set on this device before apply again, and **Take it back** undoes both.

Every device that syncs the vault holds a copy of the vault's files, so removing a device in Orbit stops agent requests without removing its files. To stop that device from reading or syncing new files, revoke its access in your Obsidian account or GitHub.

## What the team sets, and what stays yours

Settings work as described in [Change a setting](settings.md#change-a-setting). The words at the right of a section's heading say where its changes count: **For the whole team**, **All your devices** or **This device**.

- Team settings show a lock sign to members who are not maintainers and display **This setting counts for the whole team; only a maintainer can change it**.
- When the team sets a suggested value for a personal or device setting that differs from yours, the setting shows the suggested value below its explanation. Press the arrow beside its name to follow the team’s value again.
- When another member changes an open setting, or when you change it on another device, opening the word shows the new value and who changed it.

In a team workspace, opening the file list expands your assigned member folder and folds the others. You can turn this off in the file settings. When no folder is selected or pinned in a pane, Orbit tries your member folder for a new note if it belongs in that pane and you can write there.
