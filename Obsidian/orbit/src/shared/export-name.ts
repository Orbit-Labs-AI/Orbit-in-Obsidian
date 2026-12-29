import { folderKey } from "./home.ts";

export function cleanName(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").trim().replace(/[. ]+$/, "") || "export";
  return /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(safe) ? "_" + safe : safe;
}

export function checkExportPaths(entries: readonly { readonly to: string }[]): void {
  const files = new Set<string>(), folders = new Map<string, string>();
  for (const { to } of entries) {
    let parent = "";
    const parts = to.split("/");
    for (const [i, part] of parts.entries()) {
      if (part !== cleanName(part) || part.startsWith(".") || part.normalize("NFC") !== part) throw new Error("Invalid export name");
      parent = parent ? parent + "/" + part : part;
      const key = folderKey(parent);
      if (files.has(key) || folders.has(key) && (folders.get(key) !== parent || i === parts.length - 1)) throw new Error("Conflicting export names");
      if (i === parts.length - 1) files.add(key);
      else folders.set(key, parent);
    }
  }
}
