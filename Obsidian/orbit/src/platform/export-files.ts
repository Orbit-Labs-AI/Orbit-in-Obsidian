import { cleanName } from "../shared/export-name.ts";
import { folderKey } from "../shared/home.ts";

export type ExportExtension = "pdf" | "docx";

export function exportName(title: string, format: ExportExtension): string {
  const name = cleanName(title);
  return name.toLowerCase().endsWith("." + format) ? name : name + "." + format;
}

export function exportFolder(path: string, names: readonly string[], join: (dir: string, name: string) => string) {
  const taken = new Set(names.map(name => folderKey(join(path, name))));
  return {
    path,
    remember(target: string) { taken.add(folderKey(target)); },
    reserve(title: string, format: ExportExtension) {
      const name = exportName(title, format);
      const cut = name.length - format.length - 1;
      let candidate = join(path, name);
      for (let n = 2; taken.has(folderKey(candidate)); n++) {
        candidate = join(path, name.slice(0, cut) + " " + n + name.slice(cut));
      }
      taken.add(folderKey(candidate));
      return candidate;
    },
  };
}

export type ExportFolder = ReturnType<typeof exportFolder>;
