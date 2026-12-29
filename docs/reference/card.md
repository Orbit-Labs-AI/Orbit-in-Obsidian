# Link cards (`card`)

English | [简体中文](card.zh-CN.md) | [Reference index](README.md)

Draws a link as a card with title, picture and facts of what it leads to.

| Property | Value |
| --- | --- |
| Module | `card` |
| Needs | [`component`](component.md), `host` |
| Availability | — |
| Platforms | — |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `card.refresh` | Renew the link cards of this note | — | — | — |
| `card.toggle` | Turn a link into a card or back | — | — | — |

## Settings

### Link card alignment (`card.align`)

You see it only where a card is narrower than the text.

| Property | Value |
| --- | --- |
| Normal | `left` (Left) |
| Type and limits | `left` (Left), `center` (Centered) |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `left` (Left) | Link cards stand on the left. |
| `center` (Centered) | Link cards stand in the center. |

### Offline card cache limit (`card.cache-limit`)

With 0 nothing is kept.

| Property | Value |
| --- | --- |
| Normal | `300` cards |
| Type and limits | `integer (0..1000), step 50` cards |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `0` | This device keeps no link cards, so there are none offline. |
| `300` | This device keeps up to 300 link cards for reading offline. |

### Link card colour scheme (`card.color-scheme`)

When they follow, cards switch between light and dark with the theme.

| Property | Value |
| --- | --- |
| Normal | `auto` (Follow current theme) |
| Type and limits | `auto` (Follow current theme), `light` (Always light), `dark` (Always dark) |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `auto` (Follow current theme) | On this device, link cards follow the theme. |
| `light` (Always light) | On this device, link cards are always light. |
| `dark` (Always dark) | On this device, link cards are always dark. |

### Link card date format (`card.date-format`)

This is the time of publication at the foot of a card.

| Property | Value |
| --- | --- |
| Normal | `datetime` (Date and time) |
| Type and limits | `datetime` (Date and time), `date` (Date only) |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `datetime` (Date and time) | Link cards show the date and the time. |
| `date` (Date only) | Link cards show only the date. |

### Link card density (`card.density`)

Compact shows more cards at once.

| Property | Value |
| --- | --- |
| Normal | `comfortable` (Comfortable) |
| Type and limits | `comfortable` (Comfortable), `compact` (Compact) |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `comfortable` (Comfortable) | Link cards are laid out comfortably. |
| `compact` (Compact) | Link cards are laid out compactly. |

### Fetch link cards online (`card.fetch-online`)

While a card loads, the website sees the network address of this device.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | This device goes online to load link cards. |
| `false` | This device stays offline and shows only the link cards it has kept. |

### Card media max height (`card.media-height`)

Keeps tall images from filling the screen.

| Property | Value |
| --- | --- |
| Normal | `440` px |
| Type and limits | `integer (160..900), step 20` px |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `440` | On this device, images and videos in cards are at most 440 px high. |

### Turn named links into cards (`card.named-links`)

That is a link written as [name]\(address).

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | A named link on a line of its own becomes a card too. |
| `false` | A named link on a line of its own stays a text link. |

### Paste links as cards (`card.paste-as-card`)

Links already in the text stay as they are, and each card can be turned back.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | A web address pasted on an empty line becomes a link card. |
| `false` | A web address pasted on an empty line stays a plain link. |

### Link card refresh interval (`card.refresh-hours`)

A card is renewed the next time you see it after that.

| Property | Value |
| --- | --- |
| Normal | `12` hours |
| Type and limits | `integer (1..168), step 1` hours |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `12` | On this device, link cards are renewed every 12 hours. |

### Where link cards appear (`card.show-in`)

Changes only what you see; the note still holds the link.

| Property | Value |
| --- | --- |
| Normal | `both` (Live Preview and Reading View) |
| Type and limits | `both` (Live Preview and Reading View), `reading` (Reading View only), `preview` (Live Preview only), `off` (Keep as plain links) |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `both` (Live Preview and Reading View) | Links appear as cards in Live Preview and Reading view. |
| `reading` (Reading View only) | Links appear as cards only in Reading view. |
| `preview` (Live Preview only) | Links appear as cards only in Live Preview. |
| `off` (Keep as plain links) | Links don't appear as cards. |

### Show cards in archived notes (`card.show-in-archive`)

Off at first, so that old notes don't go online again and again.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Archived notes show link cards too. |
| `false` | Archived notes show plain links. |

### Default link card width (`card.width`)

Cards with a width of their own keep it.

| Property | Value |
| --- | --- |
| Normal | `550` px |
| Type and limits | `integer (320..800), step 10` px |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `550` | On this device, link cards are 550 px wide. |

### Show metrics & notes on X cards (`card.x-show-details`)

The counts are those from when the card was loaded.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Cards of X posts show counts, whom they answer and community notes. |
| `false` | Cards of X posts leave out counts, whom they answer and community notes. |

### Show media & embeds on X cards (`card.x-show-media`)

Without them a card holds only text.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Cards of X posts show images, videos and quoted posts. |
| `false` | Cards of X posts leave out images, videos and quoted posts. |
