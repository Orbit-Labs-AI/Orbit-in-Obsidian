import { cleanName } from "../../../shared/export-name.ts";
import { folderKey } from "../../../shared/home.ts";

export function safeName(raw: string): string {
  const name = cleanName(raw.normalize("NFC").replace(/^[. ]+/, ""));
  let bytes = 0, end = 0;
  for (const letter of name) {
    const n = letter.codePointAt(0)!;
    bytes += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
    if (bytes > 180) break;
    end += letter.length;
  }
  return cleanName(name.slice(0, end));
}

export function relativeLink(from: string, to: string): string {
  const parent = from.split("/").slice(0, -1), target = to.split("/");
  let common = 0;
  while (common < parent.length && parent[common] === target[common]) common++;
  const encode = (part: string) => encodeURIComponent(part).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return "../".repeat(parent.length - common) + target.slice(common).map(encode).join("/");
}

export function planNames(paths: readonly string[], title: string, separate: boolean) {
  const notes = new Map<string, string>(), folders = new Map<string, string>(), assets = new Map<string, string>();
  const used = new Set<string>(), next = new Map<string, number>();
  const reserve = (prefix: string, name: string, ext = "") => {
    const key = folderKey(prefix + name + ext);
    let number = next.get(key) ?? 1, candidate: string;
    do {
      candidate = prefix + name + (number === 1 ? "" : " " + number) + ext;
      number++;
    } while (used.has(folderKey(candidate)));
    next.set(key, number);
    used.add(folderKey(candidate));
    return candidate;
  };
  const name = safeName(title.split(/[\\/]/).at(-1) || "export");
  const many = separate && paths.length > 1;
  const directory = reserve("", many ? "assets" : name + ".assets");
  const split = paths.map(path => path.split("/"));
  let root = 0;
  while (many && split.every(parts => root < parts.length - 1 && parts[root] === split[0]![root])) root++;
  for (const [i, path] of paths.entries()) {
    const parts = split[i]!;
    let prefix = "";
    if (many) for (let j = root; j < parts.length - 1; j++) {
      const key = parts.slice(root, j + 1).join("/");
      if (!folders.has(key)) folders.set(key, reserve(prefix, safeName(parts[j]!)) + "/");
      prefix = folders.get(key)!;
    }
    notes.set(path, many ? reserve(prefix, safeName(parts.at(-1)!.replace(/\.md$/i, "")), ".md") : name + ".md");
  }
  const counts = new Map<string, number>();
  const attachment = (path: string, source: string) => {
    const known = assets.get(path);
    if (known) return known;
    const leaf = path.split("/").at(-1)!, ext = /\.[a-z0-9]{1,16}$/i.exec(leaf)?.[0] ?? "";
    let base = safeName(leaf.slice(0, leaf.length - ext.length));
    if (/^Pasted image[ _-]*\d/i.test(base)) {
      const title = notes.get(source)?.split("/").at(-1)?.slice(0, -3) ?? name;
      const n = (counts.get(title) ?? 0) + 1;
      counts.set(title, n);
      base = title + " " + n;
    }
    const to = reserve(directory + "/", base, ext);
    assets.set(path, to);
    return to;
  };
  return { name, notes, attachment };
}
