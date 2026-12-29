# Identity and devices

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

The page shows a person alone his own name, his agents and this device, each with its name. The “My name” row edits the display name through `identity.update({ called })` using the same slip as Rename and surfaces refusals inline. A generated default device name follows the window language until its owner explicitly renames the device. Waiting devices appear in Inbox (“Waiting for you”) with one-press “It’s mine” and “Not mine” actions instead of duplicating into the status bar or Settings. The pencil in the row changes a name: Enter or a press outside stores it, Escape gives it up. A name that could not be stored stays in the field, and the next Enter tries again. A name has 1 to 40 characters. Settings show the same names.

[page.ts](page.ts) decides from the list of devices what the page says, and [view.ts](view.ts) draws it. The page offers only what works on this device:

- Without a device key it says that Orbit on another device can’t be connected yet. The key itself, answering other devices and starting anew are not mentioned. The [host](../../platform/host/README.md) makes the key; the module has it only when the host offers `host.this-device`.
- With a key and a second device it also shows comparison codes. The row of a device names the step that is still missing between the two, and what becomes possible after it. The row of an agent says which devices can ask it now. Agents on other devices appear only when one of them can be asked.
- A removed device has one row. Below it stands, with both names, each of your devices that still lets it in, until nothing is left to do there.
- While this device is stopped or waits for your confirmation after a restore, a bar says what one press does and what stays. No step and no switch is offered until then.
- When this device got a new key, a bar says that it counts as a new device and asks once whether you wrote what was written here before. A yes changes the name shown on it and gives no right. A device that you had removed before says so. On your other devices the entry with the former code says that it can go.
- “Advanced” appears only when it holds something: old records once somebody has been asked about them or has answered, the answer about the time before a new key, a trusted device that was silent for 180 days, and starting this device anew when it has a key. The answer about old records changes the name shown on them, gives no right and can be taken back.

## What a restored backup can hide

Each device keeps its list of trusted and removed devices outside the vault and publishes a signed card in the vault. A restore can leave several versions of that card side by side. If any version removes a device, the removal stands. An agent can answer only if every version allows it. A version whose signature doesn’t fit counts as absent.

What stops a device goes out at once, also while a restored device waits for your confirmation: a removal, a device that you no longer count as yours, an agent that you switch off. Until you confirm, the card of this device says that none of its agents answers. Confirming publishes a new card that names the versions it settles. A switch that was off stays off until you turn it on.

A removal that this device has heard of stays, whatever becomes of the device that said it. This device names it in its own card, with the device that said it first, so that others hear it here too. Only “Still mine” on this device lifts it, and only here.

If Orbit makes a new key automatically, confirm your devices again. Only starting anew as yourself can keep your list and your names. If one of this device’s own files is missing at that moment, Orbit cannot check the earlier removals: it warns you and starts with an empty list. A removal under the former key that arrives later still counts.

If you restore both the list and the vault while offline, Orbit cannot see later changes until another device sends them. Check the list before you let agents answer requests.
