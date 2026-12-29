# Who this is

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

A name in a discussion opens a card that says who that is. The card of an agent shows the open tasks it was given; one press opens the board with exactly these. Every other name shows at once why it stands there, and the reason for an agent’s name is one press away.

[why.ts](why.ts) finds the reason: which device wrote the record, and what you have answered about that device. It repeats what is known here and decides nothing. Without a team it never mentions other people. An agent can ask for the same card with `identity.get-card`.

Another module adds a line through the point `identity.card-lines`: words, and the input with which one operation of its own shows the matter. If a line can’t be read, the card says so and shows the others.
