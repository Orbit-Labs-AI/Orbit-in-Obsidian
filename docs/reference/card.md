# Link cards (`card`)

English | [简体中文](card.zh-CN.md) | [Reference index](README.md)

Recognizes, fetches and caches X, GitHub and web page links as structured cards.

| Property | Value |
| --- | --- |
| Module | `card` |
| Needs | [`docmodel`](docmodel.md) |
| Availability | Can be switched off |
| Platforms | 12 all, 12 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `card.open-menu` | Open the menu of this link card | — | `card.open-menu` | — |
| `card.refresh` | Renew the link cards of this note | — | `card.refresh` | A note is open |
| `card.set-online` | Go online for link cards, or stop | — | `card.set-online` | — |
| `card.toggle` | Turn a link into a card or back | — | `card.update` | — |

## Settings

### Link card alignment (`card.align`)

Sets how cards are aligned within the text. It makes a difference only where a card is narrower than the text.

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

### Offline link card cache limit (`card.cache-limit`)

Sets how much this device keeps for showing cards offline; with 0 nothing is kept.

| Property | Value |
| --- | --- |
| Normal | `300` |
| Type and limits | `integer (0..1000)` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `0` | This device keeps no link cards, so there are none offline. |
| `300` | This device keeps up to 300 link cards for reading offline. |

### Link card color scheme (`card.color-scheme`)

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

Sets the format of the publication time at the foot of a card.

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

Sets how much room a card takes. Compact cards let more of them fit on the screen.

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

Lets this device read the title, summary and image of a link online. While a card loads, the website sees the network address of this device.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | This device goes online to load link cards. |
| `false` | This device stays offline and shows only the link cards it has kept. Links you paste and cards you press load in any case. |

### Link card media max height (`card.media-height`)

Limits how tall the image in a card may be, so that tall images don't fill the screen.

| Property | Value |
| --- | --- |
| Normal | `440` |
| Type and limits | `integer (160..900)` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `440` | On this device, images and videos in link cards are at most 440 px high. |

### Turn named links into cards (`card.named-links`)

Also shows links written as [name]\(address) as cards.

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

Turns a pasted address into a link card and offers the other forms beside it, the plain address included.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | A pasted web address becomes a link card on a line of its own and a short link in a sentence. |
| `false` | A pasted web address stays as it is. |

### Link card refresh interval (`card.refresh-hours`)

Sets how long the content of a card counts as current. After that, the card loads again the next time it is shown.

| Property | Value |
| --- | --- |
| Normal | `12` |
| Type and limits | `integer (1..168)` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `12` | On this device, link cards are renewed every 12 hours. |

### Where link cards appear (`card.show-in`)

Chooses the views in which links appear as cards. It changes the display only; the note still holds the link.

| Property | Value |
| --- | --- |
| Normal | `both` (Live Preview and Reading view) |
| Type and limits | `both` (Live Preview and Reading view), `reading` (Reading view only), `preview` (Live Preview only), `off` (Plain links only) |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `both` (Live Preview and Reading view) | Links appear as cards in Live Preview and Reading view. |
| `reading` (Reading view only) | Links appear as cards only in Reading view. |
| `preview` (Live Preview only) | Links appear as cards only in Live Preview. |
| `off` (Plain links only) | Links don't appear as cards. |

### Show cards in archived notes (`card.show-in-archive`)

Also shows links in archived notes as cards. It is off by default, so that old notes don't go online repeatedly.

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

Sets the default width of link cards on this device. Cards with a width of their own keep it.

| Property | Value |
| --- | --- |
| Normal | `550` |
| Type and limits | `integer (320..800)` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `550` | On this device, link cards are 550 px wide. |

### Community notes on X posts (`card.x-community-notes`)

Shows the context that readers added to a post.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Link cards of X posts show community notes. |
| `false` | Link cards of X posts leave out community notes. |

### Counts of X posts (`card.x-counts`)

Shows the engagement counts of a post as they were when the card was loaded.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Link cards of X posts show how many replies and likes there are. |
| `false` | Link cards of X posts leave out how many replies and likes there are. |

### Cover sensitive images first (`card.x-cover-sensitive`)

Covers sensitive images until you press them.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Images and videos that X marks as sensitive are covered first. |
| `false` | Images and videos that X marks as sensitive are shown at once. |

### Images and videos of X posts (`card.x-media`)

Shows images and videos in the cards of X posts; when off, a card holds only the text.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Link cards of X posts show images and videos. |
| `false` | Link cards of X posts leave out images and videos. |

### Play X videos in the note (`card.x-play-here`)

Plays X videos inside the note; when off, pressing a video opens it on X.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Videos of X posts play in the note. |
| `false` | Videos of X posts open on X. |

### Previews and articles of X posts (`card.x-previews`)

Shows link previews, articles and poll results of a post.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Link cards of X posts show link previews, polls and articles. |
| `false` | Link cards of X posts leave out link previews, polls and articles. |

### Quoted posts in X posts (`card.x-quotes`)

Shows a quoted post below the text of the card.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Link cards of X posts show the post they quote. |
| `false` | Link cards of X posts leave out the post they quote. |

### Whom an X post answers (`card.x-reply-to`)

Shows above the text of a post whom it answers.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Link cards of X posts show whom they answer. |
| `false` | Link cards of X posts leave out whom they answer. |

## Operations

### Check why link cards don't appear (`card.check`)

Says for the links of a note why each appears as a link card or doesn't: alone on its line, refused by the site, or in an archived note.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `card.refused-reason` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `note` | `string (<= 1100)` | No | The note; without it only the settings and the network are looked at |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `findings` | `array<object> (<= 50)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | There is no such note. |

#### Example

```json
{
  "input": {
    "note": "Reading/Links.md"
  }
}
```

### Copy the address of a link card (`card.copy-link`)

Puts the address that a link card leads to on the clipboard.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person only; uses `clipboard` |
| Feature | `card.menu` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `url` | `string (<= 4000)` | Yes | Link address |

#### Answer

No output.

#### Example

```json
{
  "input": {
    "url": "https://example.com/guide"
  }
}
```

### Clear link card cache (`card.delete-cache`)

Remove cached link cards on this device, either selected IDs or the whole cache.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `card.cache` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ids` | `array<string (<= 300)> (<= 1000)` | No | Card IDs to remove; omit to clear all |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `removed` | `integer (0..10000)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Fetch link card online (`card.fetch`)

Fetch fresh link card data over the public web channel.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `web` |
| Feature | `card.load-policy` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `url` | `string (<= 4000)` | Yes | Link address |
| `titled` | `boolean` | No | Has card title |
| `force` | `boolean` | No | Force refresh |
| `path` | `string (<= 1000)` | No | Note path |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `state` | `enum (7)` | Yes | — |
| `refId` | `string (<= 300) \| null` | Yes | — |
| `stale` | `boolean` | No | — |
| `reason` | `enum: blocked-url \| blocked-address \| blocked-redirect \| excluded-note` | No | — |
| `message` | `string (<= 300)` | No | — |
| `card` | `json` | No | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-in-note` | An agent can load only a link that stands in the note it names. |

#### Example

```json
{
  "input": {
    "url": "https://example.com/guide",
    "titled": true,
    "path": "Reading/Links.md"
  }
}
```

### Load link card (`card.get`)

Load plain facts for one link card from device cache or the web on demand.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `card.load-policy` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `url` | `string (<= 4000)` | Yes | Link address |
| `titled` | `boolean` | No | Has card title |
| `force` | `boolean` | No | Force refresh |
| `path` | `string (<= 1000)` | No | Note path |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `state` | `enum (7)` | Yes | — |
| `refId` | `string (<= 300) \| null` | Yes | — |
| `stale` | `boolean` | No | — |
| `reason` | `enum: blocked-url \| blocked-address \| blocked-redirect \| excluded-note` | No | — |
| `message` | `string (<= 300)` | No | — |
| `card` | `json` | No | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-in-note` | An agent can load only a link that stands in the note it names. |

#### Example

```json
{
  "input": {
    "url": "https://example.com/guide",
    "titled": true,
    "path": "Reading/Links.md"
  }
}
```

### List the link cards of a text (`card.list`)

Find standalone link lines that count as link cards, skipping code, formulas, comments and properties.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `card.link-rule` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string (<= 2000000)` | Yes | Markdown text |
| `path` | `string (<= 1000)` | No | Note path |
| `named` | `boolean` | No | Named X links as cards |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `skipped` | `boolean` | Yes | — |
| `links` | `array<object> (<= 5000)` | Yes | — |

#### Example

```json
{
  "input": {
    "text": "https://x.com/sample/status/1001"
  }
}
```

### Load the link card that was pressed (`card.load`)

Loads one link card, or one picture of it, because the person pressed it. On a phone or tablet one press makes one request.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `web` |
| Feature | `card.load-policy` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `url` | `string (<= 4000)` | Yes | Link address |
| `titled` | `boolean` | No | Has card title |
| `path` | `string (<= 1100)` | No | The note: its path in the vault or its lasting key (file:…) |
| `picture` | `integer (0..20)` | No | Which picture of the card that is shown, from 0; without it the card itself |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `state` | `enum (7)` | Yes | — |
| `refId` | `string (<= 300) \| null` | Yes | — |
| `stale` | `boolean` | No | — |
| `reason` | `enum: blocked-url \| blocked-address \| blocked-redirect \| excluded-note` | No | — |
| `message` | `string (<= 300)` | No | — |
| `card` | `json` | No | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-picture` | This link card has no such picture. |

#### Example

```json
{
  "input": {
    "url": "https://example.com/guide",
    "titled": true
  }
}
```

### Open the menu of this link card (`card.open-menu`)

Opens the menu of the link card in the line of the cursor and changes nothing.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person only |
| Feature | `card.menu` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note: its path in the vault or its lasting key (file:…) |
| `line` | `integer (1..1000000)` | Yes | Which line, from 1 |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-card` | This line shows no link card. |

#### Example

```json
{
  "input": {
    "path": "Reading/Links.md",
    "line": 3
  }
}
```

### Renew the link cards of this note (`card.refresh`)

Loads the link cards of a note again and keeps what is shown until the new facts are here. On a phone or tablet it only marks them, and the person taps each one to renew it.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `web` |
| Feature | `card.refresh` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note: its path in the vault or its lasting key (file:…) |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `cards` | `integer (0..5000)` | Yes | Link cards in the note |
| `renewed` | `integer (0..5000)` | Yes | Renewed |
| `kept` | `integer (0..5000)` | Yes | Not renewed; what was shown is kept |
| `waiting` | `integer (0..5000)` | Yes | Waiting for the person's tap |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | There is no such note. |

#### Example

```json
{
  "input": {
    "path": "Reading/Links.md"
  }
}
```

### Save link card cache entry (`card.set-cache`)

Write a cacheable link card or failure backoff entry to device cache.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `card.cache` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `put` | `object` | No | — |
| `fail` | `object` | No | — |
| `heights` | `array<object> (<= 200)` | No | How high cards that are kept are in one width |

#### Answer

No output.

### Go online for link cards, or stop (`card.set-online`)

Changes on this device whether link cards are fetched online. Once stopped, only the person's own press loads one, and those that are kept are shown as before.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation |
| Feature | `card.offline` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `online` | `boolean` | No | Whether to go online; without it the other of the two |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `online` | `boolean` | Yes | Whether it goes online now |

#### Example

```json
{
  "input": {
    "online": false
  }
}
```

### Link card cache status (`card.status`)

Read cached card count, stored height count and online state on this device.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `card.cache` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `cached` | `integer (0..10000)` | Yes | — |
| `heights` | `integer (0..500000)` | Yes | — |
| `online` | `boolean` | Yes | — |
| `inFlight` | `integer (0..1000)` | Yes | — |
| `message` | `string (<= 300)` | No | — |

#### Example

```json
{
  "input": {}
}
```

### Import saved link cards (`card.take-over`)

Read link cards from the previous cache on this device without replacing newer cards.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; uses `transfer.old-device` |
| Feature | `card.cache` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `taken` | `integer (0..1000000)` | Yes | — |
| `left` | `array<object> (<= 500)` | Yes | — |

### Change a link card in a note (`card.update`)

Shows a link that stands alone on its line as a link card or as a plain link, or sets the card's width. It changes that line only, as one step of undo.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `card.agent` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note: its path in the vault or its lasting key (file:…) |
| `line` | `integer (1..1000000)` | Yes | Which line, from 1 |
| `url` | `string (<= 4000)` | No | The address that is expected there; with another one nothing is changed |
| `as` | `enum: card \| link \| other` | No | What it is shown as |
| `width` | `integer (100..4000) \| null` | No | Width in pixels; null goes back to the default |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `changed` | `boolean` | Yes | Whether the note was changed |
| `line` | `integer (1..1000000)` | Yes | The line in which the link stands now |
| `card` | `boolean` | Yes | Whether it is a link card now |
| `width` | `integer (10..9999) \| null` | Yes | Width written in the note |

#### Refusals

| Code | Meaning |
| --- | --- |
| `moved` | The note has changed and no single link fits, so nothing was changed. |
| `no-card` | This line is shown as a plain link, which has no width. |
| `no-link` | This line is not a link that stands alone. |
| `no-note` | There is no such note. |
| `titled` | This link already has a title of its own, so nothing was changed. |

#### Example

```json
{
  "input": {
    "path": "Reading/Links.md",
    "line": 3,
    "as": "card"
  }
}
```

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `card.agent` | Control link cards from an agent | `card.update`, `card.toggle` | Shows a link that stands alone on its line as a link card or as a plain link, or sets the card's width. It changes that line only, as one step of undo. Turn a link into a card or back |
| `card.load-policy` | Lazy link card loading with concurrency and timeout | `card.fetch`, `card.get`, `card.load` | Fetch fresh link card data over the public web channel. Load plain facts for one link card from device cache or the web on demand. Loads one link card, or one picture of it, because the person pressed it. On a phone or tablet one press makes one request. |
| `card.show` | Display link cards across views without layout jump | `card.show-in` | Chooses the views in which links appear as cards. It changes the display only; the note still holds the link. |
