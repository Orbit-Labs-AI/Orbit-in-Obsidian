import { pdfCustomCss, replaceBuiltinPdf } from "../../contracts/export.ts";
import { deviceSettings, personSettings, settings, type Stay, type Stop } from "../../kernel/index.ts";
import type { ExportChoices } from "../../platform/export-adapter.ts";

export function priorChoices(old: Record<string, unknown>): ExportChoices {
  return {
    replaceBuiltin: replaceBuiltinPdf.replaces[0].read(typeof old.replaceBuiltin === "boolean" ? old.replaceBuiltin : null) ?? replaceBuiltinPdf.normal,
    customCss: pdfCustomCss.replaces[0].read(typeof old.customCss === "string" ? old.customCss : null) ?? pdfCustomCss.normal,
  };
}

export function followChoices(stay: Stay, show: (choices: Partial<ExportChoices>) => void): Stop {
  const mine = personSettings("export", stay.workspace.kind === "solo", stay.me);
  return stay.settings([replaceBuiltinPdf, pdfCustomCss], () => {
    const choices: Partial<ExportChoices> = {};
    if (stay.wrote(deviceSettings, "export", "values", replaceBuiltinPdf.id)) choices.replaceBuiltin = stay.setting(replaceBuiltinPdf);
    const css = stay.explain(pdfCustomCss);
    if (css.from !== "normal" || stay.wrote(deviceSettings, "export", "values", pdfCustomCss.id)
      || (mine && stay.wrote(settings, mine, "values", pdfCustomCss.id))) choices.customCss = css.value;
    show(choices);
  });
}
