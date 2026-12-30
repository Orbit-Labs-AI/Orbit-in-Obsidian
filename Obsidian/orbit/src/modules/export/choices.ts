import { pdfCustomCss, replaceBuiltinPdf } from "../../contracts/export.ts";
import type { Stay, Stop } from "../../kernel/index.ts";
import type { ExportChoices } from "../../platform/export-adapter.ts";

export function followChoices(stay: Stay, show: (choices: ExportChoices) => void): Stop {
  return stay.settings([replaceBuiltinPdf, pdfCustomCss], () => {
    show({ replaceBuiltin: stay.setting(replaceBuiltinPdf), customCss: stay.setting(pdfCustomCss) });
  });
}
