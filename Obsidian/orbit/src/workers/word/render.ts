import type { StillDocument } from "../../shared/still.ts";
import type { StillPaperSize } from "../../shared/still-theme.ts";
import type { WordExportResult } from "../../shared/word-export.ts";
import { buildWord } from "./export.ts";
import { buildNoteHeading } from "./heading.ts";
import { mergeTheme, themeForLanguage } from "./themes.ts";

export async function renderStillToWordBytes(
  doc: StillDocument,
  availableFonts?: ReadonlySet<string>,
  paperSize?: StillPaperSize,
): Promise<WordExportResult> {
  const base = themeForLanguage(doc.meta.language);
  const theme = mergeTheme(base, {
    ...(paperSize ? { paper: { size: paperSize } } : {}),
    cover: { enabled: false },
    contents: { enabled: false },
    headerFooter: {
      differentFirstPage: false,
    },
  });
  return buildWord(doc, { theme, ...(availableFonts && { availableFonts }) }, buildNoteHeading);
}
