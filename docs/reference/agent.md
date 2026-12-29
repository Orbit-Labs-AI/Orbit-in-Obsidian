# Agents (`agent`)

English | [简体中文](agent.zh-CN.md) | [Reference index](README.md)

Gives work to an agent, one's own, another person's or an outside one, and follows it to the result.

| Property | Value |
| --- | --- |
| Module | `agent` |
| Needs | `context`, [`identity`](identity.md), [`ops`](ops.md) |
| Availability | — |
| Platforms | 17 not stated |

## Settings

### Requests at the same time (`agent.at-once`)

The others wait in line and begin by themselves.

| Property | Value |
| --- | --- |
| Normal | `2` requests |
| Type and limits | `integer (1..8), step 1` requests |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `2` | This device works on 2 requests at once. |

### My agents change things directly (`agent.full-access`)

Only for my own agents, and every change can be undone.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | My agents change things without asking me. |
| `false` | My agents change things only after asking me. |

### Longest run (`agent.minutes`)

Then it stops; what is done stays, and it can go on.

| Property | Value |
| --- | --- |
| Normal | `60` minutes |
| Type and limits | `integer (1..240), step 1` minutes |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `60` | An agent runs for at most 60 minutes at a time. |

### Where other agent programs are (`agent.program-paths`)

Needed only where Orbit doesn't find an installed program.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<text> (<= 20)` |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `[]` | This device finds other agent programs by itself. |
| 1 item | This device looks for A where I said and finds the others by itself. |
| Multiple items | This device looks for 3 agent programs where I said and finds the others by itself. |

### Try again after an interruption (`agent.try-again`)

It may cost a second request to the model, so it is off at first.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | When a request breaks off, Orbit tries once more by itself. |
| `false` | When a request breaks off, Orbit waits until I start it again. |
