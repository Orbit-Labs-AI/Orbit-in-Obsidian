# Citations (`cite`)

English | [简体中文](README.zh-CN.md)

[How to cite](../../../../../docs/guide/cite.md) · [Contract](../../contracts/cite.ts) · [Tests](../../../test/modules/cite/)

The citation dialog opens with the search field focused. The magnifier and hint are visible; screen readers use the label **Search**.

References live in `cite.references`. Each has a stable label, earlier labels and fingerprints of the entries Orbit wrote. A note holds ordinary Markdown footnotes, not pointers that require the plugin. All edits go through `docmodel.managed` with the version that the person or agent read. An entry whose prefix no longer matches stays untouched when the bibliography is tidied.

`cite.list-references` and `cite.get-reference` return what the caller can read. Pass the note when keeping a reference for a private note. Private records have separate keys, cannot merge into shared records and are left out of reference exports. The reverse index is built on first use, invalidated on file events and filtered again for each reader.

Online lookup and local Zotero are separate device choices, both off by default. The editor searches kept records locally. A person must request a lookup; the operation accepts identifiers or a title, never a note body. An empty lookup returns focus to the search field in the library or the citation dialog without calling a register. The local reader uses only Zotero's loopback API. The check of a note is contributed to lint, and PDF and Word receive numbered entries through the export contribution.
