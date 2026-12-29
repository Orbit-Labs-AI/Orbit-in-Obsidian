# Identity and devices

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

The page shows a person alone his agents and this device, each with its name. The pencil in the row changes a name: Enter or a press outside stores it, Escape gives it up. A name has 1 to 40 characters. Settings show the same names.

[The page](view.ts) offers only what works on this device:

- Without a device key it says that Orbit on another device can’t be connected yet. The key itself, answering other devices and starting anew are not mentioned. The [host](../../platform/host/README.md) makes the key; the module has it only when the host offers `host.this-device`.
- With a key and a second device it also shows comparison codes, whether an agent answers other devices, and which devices still let a removed one in.
- “Advanced” appears only when it holds something: old records once somebody has been asked about them or has answered, a trusted device that was silent for 180 days, and starting this device anew when it has a key. The answer about old records changes the name shown on them, gives no right and can be taken back.

## What a restored backup can hide

Each device keeps its list of trusted and removed devices outside the vault and publishes a signed card in the vault. A restore can leave several versions of that card side by side. If any version removes a device, the removal stands. An agent can answer only if every version allows it. A version whose signature doesn’t fit counts as absent.

What stops a device goes out at once, also while a restored device waits for your confirmation: a removal, a device that you no longer count as yours, an agent that you switch off. Until you confirm, the card of this device says that none of its agents answers. Confirming publishes a new card that names the versions it settles. A switch that was off stays off until you turn it on.

A removal that this device has heard of stays, whatever becomes of the device that said it. This device names it in its own card, with the device that said it first, so that others hear it here too. Only “Still mine” on this device lifts it, and only here.

If Orbit makes a new key automatically, confirm your devices again. Only starting anew as yourself can keep your list and your names. If one of this device’s own files is missing at that moment, Orbit cannot check the earlier removals: it warns you and starts with an empty list. A removal under the former key that arrives later still counts.

If you restore both the list and the vault while offline, Orbit cannot see later changes until another device sends them. Check the list before you let agents answer requests.
