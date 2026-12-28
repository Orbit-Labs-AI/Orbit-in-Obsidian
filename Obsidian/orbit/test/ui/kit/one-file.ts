import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, extname, join, posix, resolve } from "node:path";
import { asText, fileOf, orbit, styles } from "./serve.ts";

/** The whole gallery in one page that opens from the disk: every source as it is, only its types stripped, held together by an import map. */
export function oneFile(): string {
  const start = "/test/ui/gallery/page.ts", imports: Record<string, string> = {}, open = [start];
  for (let name = open.pop(); name; name = open.pop()) {
    if (imports[`orbit:${name}`]) continue;
    const shown = name.endsWith("?text"), { file, type } = fileOf(name.replace("?text", "")), text = readFileSync(file, "utf8"), own = name.startsWith("/npm/") ? "/npm/" : name;
    const body = shown ? asText(text) : type === "application/json" ? text : (extname(file) === ".ts" ? stripTypeScriptTypes(text) : text).replace(/((?:from|import)\s*)(["'])([^"']+)\2/g, (all, before: string, quote: string, key: string) => {
      if (!key.startsWith(".") && !/^[@\w][\w@/.-]*$/.test(key)) return all;
      const next = key.startsWith(".") ? posix.join(posix.dirname(own), key) : `/npm/${key}`;
      open.push(next);
      return `${before}${quote}orbit:${next}${quote}`;
    });
    imports[`orbit:${name}`] = `data:${type};base64,${Buffer.from(body).toString("base64")}`;
  }
  const css = [readFileSync(join(orbit, "test/ui/host/elements.css"), "utf8"), styles(), readFileSync(join(orbit, "test/ui/gallery/gallery.css"), "utf8")];
  return readFileSync(join(orbit, "test/ui/gallery/index.html"), "utf8")
    .replace(/<link rel="stylesheet"[^>]*>\n/g, "")
    .replace("<body>", () => `${css.map(text => `<style>\n${text}</style>`).join("\n")}\n<body>\n<script type="importmap">${JSON.stringify({ imports })}</script>`)
    .replace('"./page.ts"', `"orbit:${start}"`);
}

if (import.meta.main) {
  const out = process.argv[2];
  if (!out) throw new Error("node test/ui/kit/one-file.ts OUT.html");
  mkdirSync(dirname(resolve(out)), { recursive: true });
  const page = oneFile();
  writeFileSync(out, page);
  console.log(`${resolve(out)}: ${Math.round(Buffer.byteLength(page) / 1024)} KB`);
}
