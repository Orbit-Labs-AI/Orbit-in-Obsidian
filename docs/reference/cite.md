# Citations (`cite`)

English | [简体中文](cite.zh-CN.md) | [Reference index](README.md)

References are kept once, cited after a few letters, and listed at the end of the note in a way that reads well without Orbit.

| Property | Value |
| --- | --- |
| Module | `cite` |
| Needs | [`docmodel`](docmodel.md) |
| Availability | Can be switched off |
| Platforms | 16 all, 1 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `cite.open` | Open the references | — | `cite.open` | — |
| `cite.open-cite` | Cite… | — | `cite.open-cite` | A note is open |
| `cite.tidy` | Tidy the bibliography of this note | — | `cite.update-bibliography` | A note is open |

## Settings

### Online reference lookup (`cite.ask-registers`)

When you request a lookup, this device sends only an identifier or title to Crossref, DataCite, Europe PMC or Open Library.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | This device allows online reference lookup. |
| `false` | This device keeps reference lookup offline. |

### Reference files in the vault (`cite.files`)

List BibTeX or CSL JSON files to search on any device, including exports from Zotero.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<string> (<= 20)` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `[]` | Search skips reference files. |
| 1 item | Search includes A. |
| Multiple items | Search includes 3 reference files. |

### Folder styles (`cite.folder-styles`)

Enter one folder and style per row (Reports = gbt), using plain, gbt, apa or ieee; the nearest folder takes precedence.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<string> (<= 100)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `[]` | Folders use the default style. |
| 1 item | One folder has its own style: A. |
| Multiple items | Specific styles apply to 3 folders. |

### Bibliography heading (`cite.heading`)

Leave blank to choose a heading based on the note language.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 100)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `""` | The heading follows the note language. |
| Text | The bibliography heading is …. |

### Citation style (`cite.style`)

Choose a style for new entries and for existing entries when you tidy a bibliography.

| Property | Value |
| --- | --- |
| Normal | `plain` (Orbit plain) |
| Type and limits | `plain` (Orbit plain), `gbt` (GB/T 7714—2025, numbered), `apa` (APA, 7th edition), `ieee` (IEEE) |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `plain` (Orbit plain) | Citations use Orbit plain. |
| `gbt` (GB/T 7714—2025, numbered) | Citations use the GB/T 7714—2025, numbered. |
| `apa` (APA, 7th edition) | Citations use the APA, 7th edition. |
| `ieee` (IEEE) | Citations use the IEEE style. |

### Search in Zotero (`cite.zotero`)

Look up references in Zotero on this computer without changing its library.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `true` | This device searches Zotero. |
| `false` | This device skips Zotero. |

## Operations

### Cite a reference (`cite.add-citation`)

Puts a citation behind the words that are named and its entry into the bibliography at the end of the note, as one step of undo. An entry that is there isn't written again.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `cite.set` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault or its lasting key (file:…) |
| `since` | `string (<= 40)` | Yes | The version of the note that was read |
| `offset` | `integer (0..5000000)` | No | Cursor offset in this version |
| `at` | `string (<= 2000)` | Yes | The block, as docmodel.get named it |
| `after` | `string (<= 5000)` | No | The words in the block behind which it goes; they stand there once. Without them it goes to the end of the block |
| `instead` | `string (<= 5000)` | No | The words in the block that it replaces, such as an address that was pasted; they stand there once |
| `references` | `array<key(reference)> (<= 20)` | Yes | Which references, in order |
| `pages` | `string (<= 60)` | No | Page or section, written in brackets behind the citation, such as p. 7 |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `version` | `string (<= 40)` | Yes | The version of the note that was read |
| `labels` | `array<string (<= 80)> (<= 20)` | Yes | — |
| `back` | `array<object> (<= 1000)` | Yes | What takes it back, for docmodel.patch |
| `saved` | `boolean` | Yes | Whether it is in the file; false: it is saved with the open note |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | The note can't be changed at this moment. |
| `changed` | The note has changed since it was read. Nothing was written. |
| `here` | Code, formulas and properties can't hold a citation. |
| `no-note` | There is no such note. |
| `no-reference` | There is no such reference. |
| `words` | These words don't stand exactly once in the block. |

#### Example

```json
{
  "input": {
    "file": "Whales/Dives.md",
    "since": "k3f9x2ab01",
    "at": "/7mq2c1xd",
    "after": "for more than two hours",
    "references": [
      "reference:9c1d4e7a"
    ]
  }
}
```

### Check references online (`cite.check-references`)

Asks registers whether references exist, were retracted or corrected, whether a preprint has been published and whether addresses answer, and keeps the result with each reference. Only the number or title is sent.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `net`, `web` |
| Feature | `cite.check-online` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `references` | `array<key(reference)> (<= 100)` | Yes | Which ones |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `checked` | `array<object> (<= 100)` | Yes | — |
| `silent` | `array<object> (<= 10)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `off` | Asking registers is switched off in the settings. |

#### Example

```json
{
  "input": {
    "references": [
      "reference:9c1d4e7a"
    ]
  }
}
```

### Check the connection to Zotero (`cite.check-zotero`)

Sees whether Zotero runs on this computer and lets itself be read. It asks on this computer only, and only reads.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; Computer only; uses `net` |
| Feature | `cite.zotero` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `state` | `enum: ready \| closed \| locked \| stranger` | Yes | — |
| `version` | `string (<= 40)` | No | — |

#### Example

```json
{
  "input": {}
}
```

### Copy entry (`cite.copy-reference`)

Copies the formatted reference to the clipboard.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `clipboard` |
| Feature | `cite.on-screen` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | Yes | Which reference |
| `style` | `enum: plain \| gbt \| apa \| ieee` | No | Style of the entries |

#### Answer

No output.

#### Example

```json
{
  "input": {
    "reference": "reference:9c1d4e7a"
  }
}
```

### Keep a reference (`cite.create-reference`)

Keeps a work that was looked up, or one that is typed in. The same work is kept once: if it is there already, only what was missing is added and the day of the check renewed. What is typed in counts as not confirmed. An agent looks a work up first and never fills in facts from memory.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `cite.library` |

#### Input

`object`

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | Yes | Which reference |
| `label` | `string (<= 80)` | Yes | What stands between [^ and ] in a note: small letters, digits and hyphens |
| `was` | `boolean` | Yes | Whether it was kept before |

#### Refusals

| Code | Meaning |
| --- | --- |
| `label` | This label belongs to another reference. |
| `look-up` | Look this number up with cite.list-candidates first; an answer is remembered until Obsidian closes. |
| `no-note` | There is no such note. |
| `untitled` | It needs a title. |

#### Example

```json
{
  "input": {
    "id": "doi:10.1038/nature14539"
  }
}
```

### Delete a reference (`cite.delete-reference`)

Deletes a reference. Citations and entries in notes stay as ordinary footnotes.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `cite.library` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | Yes | Which reference |
| `cited` | `boolean` | No | Also when notes still cite it |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `cited` | Notes still cite it. |
| `no-reference` | There is no such reference. |

#### Example

```json
{
  "input": {
    "reference": "reference:9c1d4e7a"
  }
}
```

### Write a reference file (`cite.export-references`)

Writes references into the vault as a .bib or CSL JSON file, for Zotero, LaTeX and Pandoc.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; uses `files` |
| Feature | `cite.files` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | Where to, ending in .bib or .json |
| `of` | `object` | No | Only what this note cites, or these; all unless said otherwise |
| `replace` | `boolean` | No | Replace a file of that name |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | — |
| `count` | `integer (0..1000000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `ending` | The name has to end in .bib or .json. |
| `exists` | A file of that name exists. |
| `no-note` | There is no such note. |
| `none` | There are no references to write. |

#### Example

```json
{
  "input": {
    "path": "References.bib"
  }
}
```

### Read a reference (`cite.get-reference`)

Gives all that is known about a reference, its entry in a style, how far it is confirmed and which notes cite it.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `cite.library` |

#### Input

`object`

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `kind` | `enum (15)` | Yes | Kind of reference |
| `title` | `string (<= 2000)` | Yes | Title |
| `authors` | `array<object> (<= 500)` | Yes | Authors in their order |
| `issued` | `string (<= 10)` | No | When it appeared: 2025, 2025-08 or 2025-08-05 |
| `container` | `string (<= 2000)` | No | The journal, book, conference or site it belongs to |
| `editors` | `array<object> (<= 500)` | No | Editors |
| `publisher` | `string (<= 300)` | No | Publisher |
| `place` | `string (<= 300)` | No | Place |
| `volume` | `string (<= 300)` | No | Volume |
| `issue` | `string (<= 300)` | No | Issue |
| `pages` | `string (<= 300)` | No | Pages |
| `edition` | `string (<= 300)` | No | Edition |
| `version` | `string (<= 300)` | No | Version, such as v5 of a preprint |
| `doi` | `string (<= 300)` | No | DOI |
| `arxiv` | `string (<= 300)` | No | arXiv number |
| `pmid` | `string (<= 300)` | No | PubMed number |
| `isbn` | `string (<= 300)` | No | ISBN |
| `url` | `string (<= 2000)` | No | Address on the web |
| `language` | `string (<= 300)` | No | Its language, such as zh or en |
| `seen` | `date` | No | The day on which it was read on the web |
| `abstract` | `string (<= 20000)` | No | Abstract |
| `more` | `record<string, string (<= 5000)>` | No | Other CSL variables under their own names |
| `reference` | `key(reference)` | Yes | Which reference |
| `label` | `string (<= 80)` | Yes | What stands between [^ and ] in a note: small letters, digits and hyphens |
| `also` | `array<string (<= 80)> (<= 50)` | Yes | — |
| `origin` | `enum: register \| page \| zotero \| file \| person` | Yes | Where these facts come from |
| `register` | `string (<= 300)` | No | Which register or file |
| `state` | `enum: confirmed \| unconfirmed \| retracted \| doubted \| corrected \| unreachable` | Yes | How far it is confirmed |
| `confirmed` | `date-time \| null` | Yes | — |
| `noticeLink` | `string (<= 2000)` | No | — |
| `published` | `string (<= 300)` | No | — |
| `files` | `array<key(file)> (<= 20)` | Yes | — |
| `entry` | `string (<= 8000)` | Yes | Its entry in the style |
| `notes` | `array<object> (<= 200)` | Yes | The notes that cite it |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-reference` | There is no such reference. |

#### Example

```json
{
  "input": {
    "label": "tyack2024deep"
  }
}
```

### Look a work up (`cite.list-candidates`)

Asks registers, Zotero on this computer and reference files in the vault for a work, by DOI, arXiv number, ISBN, PubMed number or title. Only the number or these words are sent, and nothing is written.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `net`, `web`, `files` |
| Feature | `cite.look-up` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string (<= 2000)` | Yes | A number, an address, or title and author |
| `from` | `array<enum: registers \| zotero \| files> (<= 3)` | No | Ask only these; all unless said otherwise |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `candidates` | `array<object> (<= 50)` | Yes | — |
| `silent` | `array<object> (<= 10)` | Yes | Who didn't answer, and why |

#### Refusals

| Code | Meaning |
| --- | --- |
| `nothing` | Nothing was found. Check the number, or type the facts in. |
| `off` | Asking registers is switched off in the settings. |
| `wait` | The register asks to wait before the next question. |

#### Example

```json
{
  "input": {
    "text": "10.1038/nature14539"
  }
}
```

### List the citations of a note (`cite.list-citations`)

Lists what a note cites in the order of first use, with numbers, entries in a style and how far each is confirmed.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `cite.in-files` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault or its lasting key (file:…) |
| `style` | `enum: plain \| gbt \| apa \| ieee` | No | Style of the entries |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `version` | `string (<= 40)` | Yes | The version of the note that was read |
| `style` | `enum: plain \| gbt \| apa \| ieee` | Yes | Style of the entries |
| `citations` | `array<object> (<= 5000)` | Yes | — |
| `notes` | `integer (0..5000)` | Yes | How many ordinary footnotes there are |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | There is no such note. |

#### Example

```json
{
  "input": {
    "file": "Whales/Dives.md"
  }
}
```

### Search the references (`cite.list-references`)

Searches the references that are kept by title, author, year or label, or lists those that aren't confirmed, cited nowhere or kept twice.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `cite.library` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `words` | `string (<= 300)` | No | Words to look for |
| `only` | `enum: unconfirmed \| warned \| uncited \| double` | No | Only these |
| `kind` | `enum (15)` | No | Kind of reference |
| `after` | `string (<= 200)` | No | next of the answer before |
| `limit` | `integer (1..200)` | No | How many at most, 50 unless said otherwise |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `references` | `array<object> (<= 200)` | Yes | — |
| `all` | `integer (0..1000000)` | Yes | How many there are |
| `next` | `string (<= 200) \| null` | Yes | — |

#### Example

```json
{
  "input": {
    "words": "whales 2024"
  }
}
```

### Merge two references (`cite.merge-references`)

Makes one reference of two that are the same work and fills in what one of them lacked. Both labels go on working in notes.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `cite.same-work` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `keep` | `key(reference)` | Yes | The one that stays |
| `drop` | `key(reference)` | Yes | The one that goes into it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | Yes | Which reference |
| `label` | `string (<= 80)` | Yes | What stands between [^ and ] in a note: small letters, digits and hyphens |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-reference` | There is no such reference. |
| `same` | Choose two different references. |

#### Example

```json
{
  "input": {
    "keep": "reference:9c1d4e7a",
    "drop": "reference:b27f03aa"
  }
}
```

### Open the references (`cite.open`)

Shows the references, or one of them. While the person looks at something else it is only offered.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `cite.library` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | No | Which reference |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-reference` | There is no such reference. |

#### Example

```json
{
  "input": {}
}
```

### Cite… (`cite.open-cite`)

Opens the dialog in which somebody chooses what to cite at the cursor; a number or an address can be pasted to look it up. Nothing is written yet.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `cite.find` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | No | The note: its path in the vault or its lasting key (file:…) |
| `from` | `integer (0..5000000)` | No | Paste position |
| `text` | `string (<= 2000)` | No | What to look for at first |
| `instead` | `string (<= 5000)` | No | The words in whose place the citation goes, such as an address that was pasted |
| `footnote` | `string (<= 5000)` | No | Which footnote of the note: what stands in [^…], or the whole words of an inline one |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | There is no such note. |

#### Example

```json
{
  "input": {}
}
```

### Tidy the bibliography (`cite.update-bibliography`)

Writes the bibliography at the end of a note again in its style: missing entries are added and all stand in the order of first use. Words that somebody added behind an entry stay. An entry that somebody reworded isn't touched, and is named.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `cite.bibliography` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | No | The note: its path in the vault or its lasting key (file:…) |
| `path` | `string (<= 1100)` | No | The note: its path in the vault or its lasting key (file:…) |
| `since` | `string (<= 40)` | No | The version of the note that was read |
| `style` | `enum: plain \| gbt \| apa \| ieee` | No | Style of the entries |
| `anyway` | `array<string (<= 80)> (<= 1000)` | No | Reworded entries to write again all the same |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `version` | `string (<= 40)` | Yes | The version of the note that was read |
| `written` | `integer (0..5000)` | Yes | How many entries were written |
| `left` | `array<string (<= 80)> (<= 1000)` | Yes | Reworded entries that were left alone |
| `back` | `array<object> (<= 1000)` | Yes | What takes it back, for docmodel.patch |
| `saved` | `boolean` | Yes | Whether it is in the file; false: it is saved with the open note |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | The note can't be changed at this moment. |
| `changed` | The note has changed since it was read. Nothing was written. |
| `no-note` | There is no such note. |
| `none` | This note cites nothing. |

#### Example

```json
{
  "input": {
    "file": "Whales/Dives.md",
    "style": "gbt"
  }
}
```

### Let a footnote cite a reference (`cite.update-citation`)

Makes a footnote of a note cite the reference that is named: every place that uses it gets the label of the reference and the entry is written in the style, as one step of undo. The old words of the footnote stay behind the entry unless they are to be dropped.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `cite.adopt` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault or its lasting key (file:…) |
| `since` | `string (<= 40)` | Yes | The version of the note that was read |
| `footnote` | `string (<= 5000)` | Yes | Which footnote of the note: what stands in [^…], or the whole words of an inline one |
| `reference` | `key(reference)` | Yes | Which reference |
| `drop` | `boolean` | No | Drop the old words of the footnote |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `version` | `string (<= 40)` | Yes | The version of the note that was read |
| `label` | `string (<= 80)` | Yes | What stands between [^ and ] in a note: small letters, digits and hyphens |
| `places` | `integer (0..5000)` | Yes | How many places changed |
| `back` | `array<object> (<= 1000)` | Yes | What takes it back, for docmodel.patch |
| `saved` | `boolean` | Yes | Whether it is in the file; false: it is saved with the open note |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | The note can't be changed at this moment. |
| `changed` | The note has changed since it was read. Nothing was written. |
| `no-footnote` | The note has no such footnote. |
| `no-note` | There is no such note. |
| `no-reference` | There is no such reference. |

#### Example

```json
{
  "input": {
    "file": "Whales/Dives.md",
    "since": "k3f9x2ab01",
    "footnote": "1",
    "reference": "reference:9c1d4e7a"
  }
}
```

### Correct a reference (`cite.update-reference`)

Corrects what is known about a reference. When title, authors, year or number change, it has to be confirmed again. Entries that stand in notes don't change by themselves.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `cite.correct` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | Yes | Which reference |
| `set` | `object` | Yes | Only what changes |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `reference` | `key(reference)` | Yes | Which reference |
| `label` | `string (<= 80)` | Yes | What stands between [^ and ] in a note: small letters, digits and hyphens |
| `notes` | `integer (0..1000000)` | Yes | In how many notes the entry is now out of date |

#### Refusals

| Code | Meaning |
| --- | --- |
| `label` | This label belongs to another reference. |
| `no-reference` | There is no such reference. |
| `untitled` | It needs a title. |

#### Example

```json
{
  "input": {
    "reference": "reference:9c1d4e7a",
    "set": {
      "pages": "436-444"
    }
  }
}
```
