# Module `ui`

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

Owns the look of the window. The components that all modules draw with are in [`src/ui`](../../ui/index.ts). The contract is [ui.ts](../../contracts/ui.ts).

## Orbit's look or one's own theme

`ui.set-look { look: "orbit" | "own" }` sets the theme from the one-time notice after the first start, General settings or a command. On first start in a fresh vault (unless Orbit's look is already active), Orbit leaves the window unchanged and shows one quiet auto-dismissing notice with **Try it** (followed by **Undo** when tried); updates and later starts show no notice. Agents must ask permission before calling it. It answers which look was on before. If that look is on already, nothing changes.

Orbit's look is a theme of Obsidian with the name `Orbit`, not a style of the plugin. So it is there from the first moment of a start, a snippet still wins against it, and it stays when Orbit is switched off.

| Step | If it fails |
| --- | --- |
| Write what is missing or older in `themes/Orbit/`: `theme.css`, then `manifest.json` | What was there before is put back |
| Remember the person's own theme on this device | The files are taken back |
| Put the theme on, and wait until Obsidian has loaded it, however long this device takes to read it | The theme from before is on again, the files are taken back |

If this version of Obsidian doesn't let a plugin change the theme, the files stay and the refusal says where to choose it. `own` puts the remembered theme on, or Obsidian's own look if that theme is gone.

Only Obsidian knows which look is on. The settings read it there and follow every change, also one made in Obsidian's own settings. The person's theme is noted when he takes Orbit's look and at each start.

## Files that somebody has changed

Each file says itself whether it is still as Orbit wrote it ([files.ts](files.ts)): the first line of `theme.css` holds its version and the digest of the rest, and the manifest equals the text that belongs to its version. This works on every device and needs no memory. A changed file is never overwritten; this is said once for each version, and always on the page General. A file from a newer Orbit on another device stays too. Missing and older files are written at the start.

While a file is written, a copy stands beside it as `.part`. If Obsidian ends in between, the next start sees that the file is the beginning of the copy, and writes it again.

## Changing the look

[theme.ts](theme.ts) is generated. Change [map.json](../../../scripts/look/map.json) or the [tokens](../../../scripts/look/tokens/) copied from Orbit Brand, raise `theme.version` in the map, and run this from the repository root:

```sh
node Obsidian/orbit/scripts/look/build.ts
npm run check:look
node Obsidian/orbit/test/ui/look/record.ts
node Obsidian/orbit/test/ui/look/measure.ts --numbers
```

`record.ts` and `measure.ts` require Chrome and an installed copy of Obsidian. `record.ts` notes where Obsidian sets our variables and what the proofs of the components wear. `measure.ts` checks contrast, syntax, snippets and accents, and that a map with a mistake is refused; its parts `values`, `snippets`, `accents` and `faults` run alone if you name them.

## Tests

`npm test -- modules/ui/look` runs the operation on a stand-in of Obsidian's themes and lets every step fail and every step be the last one before Obsidian ends. `node Obsidian/orbit/test/modules/ui/look.app.check.ts` walks through it in an isolated Obsidian; its parts are in `appParts`, and `updated` shows what somebody sees whose Orbit is older than the choice.

The look works the same on macOS, Windows, Linux, tablets and phones. Windows, Linux and real phones have not been tried yet.
