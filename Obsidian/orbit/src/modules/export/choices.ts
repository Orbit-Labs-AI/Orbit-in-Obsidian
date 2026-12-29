import { pdfCustomCss, replaceBuiltinPdf } from "../../contracts/export.ts";
import { deviceSettings, personSettings, settings, updateSettings, type Json, type Stay, type Stop } from "../../kernel/index.ts";
import type { ExportChoices, ExportHostAdapter } from "../../platform/export-adapter.ts";
import { samePerson } from "../../shared/author.ts";

const module = "export";

function decided(stay: Stay, of: typeof replaceBuiltinPdf | typeof pdfCustomCss): boolean {
  const written = (table: typeof settings | typeof deviceSettings, id: string | undefined) =>
    id === undefined ? null : stay.wrote(table as typeof settings, id, "values", of.id);
  if (of.for === "device") return written(deviceSettings, module) !== null;
  const solo = stay.workspace.kind === "solo";
  return written(settings, personSettings(module, solo, stay.me)) !== null
    || !solo && samePerson(written(settings, personSettings(module, true, stay.me)), stay.me);
}

export function followChoices(stay: Stay, show: (choices: ExportChoices) => void): Stop {
  return stay.settings([replaceBuiltinPdf, pdfCustomCss], () => show({ replaceBuiltin: stay.setting(replaceBuiltinPdf), customCss: stay.setting(pdfCustomCss) }));
}

export async function takeOverChoices(stay: Stay, host: Pick<ExportHostAdapter, "readOldChoices">): Promise<void> {
  const open = [replaceBuiltinPdf, pdfCustomCss].filter(of => !decided(stay, of));
  if (!open.length) return;
  const old = await host.readOldChoices();
  for (const one of open) for (const { key, read } of one.replaces) {
    const value = read(old[key.slice(key.lastIndexOf("/") + 1) as keyof ExportChoices] as Json);
    if (value !== undefined && value !== one.normal) await stay.call(updateSettings, { set: { [one.id]: value }, for: one.for });
  }
}
