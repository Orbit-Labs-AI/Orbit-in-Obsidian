# Identity and devices

English | [简体中文](README.zh-CN.md)

The page shows a person alone his own name, his agents and this device, each with its name. The “My name” row edits the display name through `identity.update({ called })` using the same slip as Rename and surfaces refusals inline. A generated default device name follows the window language until its owner explicitly renames the device. Waiting devices appear in Inbox (“Waiting for you”) with one-press “It’s mine” and “Not mine” actions instead of duplicating into the status bar or Settings. The pencil in the row changes a name: Enter or a press outside stores it, Escape gives it up. A name that could not be stored stays in the field, and the next Enter tries again. A name has 1 to 40 characters. Settings show the same names. On their page General, the row **Workspace** says whether the vault is a personal or a team workspace, and the list of pages repeats it.

Your agent can change your display name, rename this device and link or unlink earlier records under your name. Each change offers Undo on this device. A name grants no rights. Only you can grant or withdraw device trust.

[page.ts](page.ts) decides from the list of devices what the page says, and [view.ts](view.ts) draws it. The page offers only what works on this device:

- Without a device key it says that Orbit on another device can’t be connected yet. The key itself, answering other devices and starting anew are not mentioned. The [host](../../platform/host/README.md) makes the key; the module has it only when the host offers `host.this-device`.
- With a key and a second device it also shows comparison codes. The row of a device names the step that is still missing between the two, and what becomes possible after it. The row of an agent says which devices can ask it now. Agents on other devices appear only when one of them can be asked.
- A removed device has one row. Below it stands, with both names, each of your devices that still lets it in, until nothing is left to do there.
- While this device is stopped or waits for your confirmation after a restore, a bar says what one press does and what stays. No step and no switch is offered until then.
- When this device got a new key, a bar says that it counts as a new device and asks once whether you wrote what was written here before. A yes changes the name shown on it and gives no right. A device that you had removed before says so. On your other devices the entry with the former code says that it can go.
- “Advanced” appears only when it holds something: old records once somebody has been asked about them or has answered, the answer about the time before a new key, a trusted device that was silent for 180 days, and starting this device anew when it has a key. The answer about old records changes the name shown on them, gives no right and can be taken back.

## Joining a team and checking an invitation

In a team vault, open “Identity and devices” and choose “Join the team”. Enter your name or choose it from the list. If you already joined from another device, first confirm that device as yours or identify your earlier writing. “Change my name” keeps your earlier names searchable. Two people who picked the same name offline keep separate entries.

“Copy invitation link” on the page “Members” shares this vault’s name, your displayed name and this device’s public key. It gives no access. Open the link in the same vault, compare codes with the owner, and tick only the devices you have checked. None is selected in advance. If a device was removed, it cannot be confirmed again under that key. Opening a link never confirms a device.

Before you select a device, the invitation shows the colleague’s name and keeps the confirmation button disabled. If you already confirmed one of their devices, confirming another one under their name links it to the same person. Choose “Confirm as my devices” only for your own devices. Orbit takes a confirmed name from the device cards you have checked here. A rename from an unconfirmed or removed device cannot replace it.

## Members and groups

The page “Members” lists everybody whom one can choose or mention, a line each. Next to a name stands what is still missing: he hasn’t joined yet, or nobody has checked his device here. A press on the line shows the card of that person. The list names people and gives no right.

The board module adds **Create board note** beside the board link on a team member’s card. The card supplies the member’s name and identity. Personal workspaces and agent cards do not offer this action.

- Anybody, and any agent, can add a name before that person joins, rename it, say that he has left, or delete it. It happens at once, and the line that says so has an Undo. Once somebody has joined himself, only he changes his name, and only he or a maintainer says that he has left. Marking somebody as having left doesn’t stop his devices.
- The key of an entry is made from the GitHub username or the name, so two devices that add the same person while apart make one entry. If they give one person two names, the list asks once which one to show. The other one still finds him. A key that was deleted can’t be used again: the next entry is `gh-bob~2`, and it still answers for `gh-bob`.
- Each person gets a colour with his entry. It doesn’t change when others join.
- “Names from a note” takes the first column of the tables in one note, which the team names in its settings: GitHub usernames in backticks, or, if there are none, the names in the first table. These people can be chosen at once. The note stays the only source: Orbit reads it again when it changes and writes its names down nowhere else.

A group puts several members under one name, so that one @ mentions them. An @ that was sent keeps the people of that moment. Groups and people never share a name.

[naming.ts](team/members/naming.ts) holds the rule for names, [names.ts](team/members/names.ts) decides in which order a name is believed, [note.ts](team/members/note.ts) reads the note. Other modules get the list through the point `identity.members`, and the name of whoever wrote something through `byline`.

## Folders of members

Earlier folder assignments are shown on this device only when the roster, folder map and matching marker agree. They do not grant membership, move folders or replace a current assignment.

Who has joined gets a place for his own pages and one for his weekly reports. The settings of the team say where. No empty folder is made: Orbit notes the place, and the folder appears with its first page.

- With a new name both folders move, and Obsidian updates the links. Only the devices of the person himself move them. Both destinations are checked before anything moves. A folder that he has renamed himself, or a name that differs only in upper and lower case, stays as it is.
- If a folder with pages stands at his place already, Orbit doesn’t take it. The page “Identity and devices” asks him once whether it is his. An empty folder, or one that an earlier Orbit had made for him, is taken without a question.
- Folders of two people never overlap: one that lies in somebody else’s, or has his inside, can’t be taken or moved. Upper and lower case and the ways to write an accent make no difference.
- Before a move this device writes down what it is about to do. If Orbit ends in the middle, the next start finishes the move or sees that it has happened. Nothing is copied or deleted.
- When somebody moves such a folder by hand, the new place is noted for everybody. If that happened while Orbit was closed, the pages in it tell where it went, if they all agree.
- A move that can’t be made shows in the status bar with its reason. The folder stays where it is until then.

[place.ts](team/folders/place.ts) holds the rules for the places, [keep.ts](team/folders/keep.ts) makes the moves.

## What a restored backup can hide

Each device keeps its list of trusted and removed devices outside the vault and publishes a signed card in the vault. A restore can leave several versions of that card side by side. If any version removes a device, the removal stands. An agent can answer only if every version allows it. A version whose signature doesn’t fit counts as absent.

What stops a device goes out at once, also while a restored device waits for your confirmation: a removal, a device that you no longer count as yours, an agent that you switch off. Until you confirm, the card of this device says that none of its agents answers. Confirming publishes a new card that names the versions it settles. A switch that was off stays off until you turn it on.

When this device wakes, it checks earlier signed cards from devices it knows. Undoing a card while this device was asleep does not cancel a removal recorded on it. If part of the history is missing, Orbit waits for it to arrive before using those earlier cards. It does not restore old names or agent settings from them.

A removal that this device has heard of stays, whatever becomes of the device that said it. This device names it in its own card, with the device that said it first, so that others hear it here too. Only “Still mine” on this device lifts it, and only here.

On the page of people and devices, acts on reviews, decisions and members' names that have no valid signature or come from a device nobody has confirmed are listed under "Not confirmed" with what it is, in whose name, when, why it does not count and, for a device waiting, the way to it; the Identity overview names the number of devices that wait. A device that cannot sign refuses to approve, vote, decide or rename a member. A removal names the signed team changes of the removed device that had counted until then. They keep their effect on every device. Whatever that device signs afterwards has none, in whatever order it arrives. Removing a device that was never confirmed here confirms nothing it wrote. A removal made by an older Orbit names nothing: none of the removed device’s team changes count until you confirm them on the device that removed it (`identity.remove-device` with `late`).

If Orbit makes a new key automatically, confirm your devices again. Only starting anew as yourself can keep your list and your names. If one of this device’s own files is missing at that moment, Orbit cannot check the earlier removals: it warns you and starts with an empty list. A removal under the former key that arrives later still counts.

If you restore both the list and the vault while offline, Orbit cannot see later changes until another device sends them. Check the list before you let agents answer requests.
