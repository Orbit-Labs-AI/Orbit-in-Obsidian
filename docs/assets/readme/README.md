# README assets

English | [简体中文](README.zh-CN.md)

This folder stores the marks, diagrams, and product screenshots shown in the repository `README.md` and `README.zh-CN.md`. Every mark follows its owner's usage rules.

## Marks

| File | Owner and source | Notes |
| --- | --- | --- |
| `orbit-o-icon.svg` | Orbit Labs, `Orbit Brand` (`main` `0170385`), `identity/kits/2026-10-31/01-app-icon/orbit-o-icon.svg` | Top-down O on a transparent background (light theme). The original path and slate fill are unchanged. The app tile was removed and the viewBox cropped. SHA-256: `e6ef3694d97c6a0a7e0201a0b414cbe965759f3bead9655edee67500a9651f88`. |
| `orbit-o-icon-night.svg` | Orbit Labs, `Orbit Brand` (`main` `0170385`), `identity/kits/2026-10-31/01-app-icon/orbit-o-icon-night.svg` | Top-down O on a transparent background (dark theme). The original path and champagne gradient are unchanged. The app tile was removed and the viewBox cropped. SHA-256: `2925571cdf5b4022ad2fc1949c38df75e4acdc616e7c3281c9c3295307954788`. |
| `orbit-mark-ink.svg` | Orbit Labs, `Orbit Brand` (`main` `0170385`), `identity/kits/2026-10-31/03-mark/orbit-mark-ink.svg` | Unchanged slate mark (`#5f6b6f`) for light backgrounds. SHA-256: `cf447793c5a58da316b8cbd724bebfe8a42746e91364c6ad8de95cd71a0c7c40`. |
| `orbit-mark-paper.svg` | Orbit Labs, `Orbit Brand` (`main` `0170385`), `identity/kits/2026-10-31/03-mark/orbit-mark-paper.svg` | Unchanged paper mark (`#f5f4f0`) for dark backgrounds. SHA-256: `e5207f047c50ae9e241e2e786af4194e6f701dcf7f961b746ac8b145163b8f72`. |
| `orbit-mark-product.svg` | Orbit Labs, `Orbit Brand` (`feat/orbit-in-obsidian` `37a17d9`), `products/orbit-in-obsidian/icons/mark.svg` | Unchanged product icon registered inside Obsidian as `orbit-mark`. At 16 px its stroke is thin (0.2 to 0.7 units); a bolder small-size cut awaits review in `Orbit Brand`. SHA-256: `1281c2c09a7b26ef6c7028b47966ec358fe054d40665c00c86d57c378c1c6a1d`. |
| `alphaino-mark.svg` | Alphainfix (founding member of Orbit), `AlphainO` (`9e8663f`), `plugin/src/icon.ts` (`alphaino-panda-color`) | Vector export of the red panda mascot 美美 in three flat fills (`#FAF5E3`, `#EB4222`, `#6A0907`). Written consent for public redistribution is tracked on the release checklist. SHA-256: `a750e0489abad8c31b8eb12091ee8119255bcf4ed1c236813b119fa05a5ce606`. |
| `obsidian-logo-gradient.svg` | Obsidian, downloaded unmodified from `https://obsidian.md/images/obsidian-logo-gradient.svg` on 2026-12-29 | Kept byte-for-byte unchanged per [Obsidian Brand Guidelines](https://obsidian.md/brand): not edited, distorted, recolored, or combined into another mark. Displayed independently with a link to [obsidian.md](https://obsidian.md/). SHA-256: `119b01b96c99f736098742c329f440313b6763bd2aea22cafe08179699431280`. |

Orbit in Obsidian is made by Orbit Labs. Obsidian's makers have no part in it and do not endorse it.

## Diagrams and screenshots

| File | Content | Source |
| --- | --- | --- |
| `architecture-en-light.svg`, `architecture-en-dark.svg`, `architecture-zh-light.svg`, `architecture-zh-dark.svg` | Data flow through the operation layer, separate vault logs, local storage, sync carriers, and model API boundary | Generated for this repository; checked at 680 px with headless layout verification |
| `board-desktop-light.png`, `board-desktop-dark.png` | Desktop task board in light and dark appearance (1600 x 1075, quantized PNG) | Captured 2026-12-29 from the development build using synthetic vault data |
| `board-phone-light.png`, `board-phone-dark.png` | Phone-width task board at 390 px viewport in light and dark appearance (600 x 1298, quantized PNG) | Captured 2026-12-29 from the development build using synthetic vault data |

Replace the four board screenshots after the final interface pages land for release. Keep only synthetic notes and names in every screenshot.
