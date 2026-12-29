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

Each device keeps its own list of trusted and removed devices outside the vault, and publishes a signed card in it. If only one of the two is restored from an older backup, the other still tells of later removals. If the list and the vault are both restored to an older state while the device is offline, no rule can notice what was removed or switched off since then. This lasts until newer records arrive from another device. After such a restore, check the list of devices before you let an agent answer other devices.

## Who this is

A name in a discussion opens a card that says who that is. The card of an agent shows the open tasks it was given; one press opens the board with exactly these. Every other name shows at once why it stands there, and the reason for an agent’s name is one press away.

[card/why.ts](card/why.ts) finds the reason: which device wrote the record, and what you have answered about that device. It repeats what is known here and decides nothing. Without a team it never mentions other people. An agent can ask for the same card with `identity.get-card`.

Another module adds a line through the point `identity.card-lines`: words, and the input with which one operation of its own shows the matter. If a line can’t be read, the card says so and shows the others.
