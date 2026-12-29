import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const orbit = resolve(import.meta.dirname, "../../..");
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".ts": "text/javascript", ".css": "text/css", ".json": "application/json" };
const packages: Record<string, string> = {
  "@codemirror/commands": "dist/index.js", "@codemirror/state": "dist/index.js", "@codemirror/view": "dist/index.js",
  "@codemirror/language": "dist/index.js", "@codemirror/streamparser": "dist/index.js",
  "@lezer/common": "dist/index.js", "@lezer/highlight": "dist/index.js", "@marijn/find-cluster-break": "src/index.js",
  crelt: "index.js", "style-mod": "src/style-mod.js", "w3c-keyname": "index.js",
  preact: "dist/preact.mjs", "preact/hooks": "hooks/dist/hooks.mjs", "@preact/signals": "dist/signals.mjs", "@preact/signals-core": "dist/signals-core.mjs", yaml: "browser/index.js", docx: "dist/index.mjs", "docx/math": "dist/math.mjs",
};
/** Inside the real program its own module is already there; it is handed on by the window. */
const given: Record<string, string> = { obsidian: "/test/ui/gallery/obsidian.js", yaml: "/npm/yaml/browser/index.js" };
const folderOf = (name: string) => {
  const own = name.startsWith("@") ? name : name.split("/")[0]!;
  let folder = dirname(fileURLToPath(import.meta.resolve(own)));
  while (!folder.endsWith(own)) folder = dirname(folder);
  return folder;
};

/** Where a source or a package lies, by the address under which a page asks for it. */
export function fileOf(name: string): { readonly file: string; readonly type: string } {
  const own = Object.keys(packages).find(key => name === `/npm/${key}`);
  if (own) {
    const file = join(folderOf(own), packages[own]!);
    return { file, type: types[extname(file)] ?? "text/plain" };
  }
  const sub = Object.keys(packages).find(key => name.startsWith(`/npm/${key}/`));
  if (sub) {
    const root = folderOf(sub);
    const file = resolve(root, name.slice(`/npm/${sub}/`.length));
    if (!file.startsWith(root)) throw new Error("outside of the package");
    return { file, type: types[extname(file)] ?? "text/plain" };
  }
  const file = resolve(orbit, `.${name}`);
  if (!file.startsWith(orbit)) throw new Error("outside of the package");
  return { file, type: types[extname(file)] ?? "text/plain" };
}

/** `import source from "./x.ts?text"`: the file as it was written, for a page that shows it. */
export const asText = (text: string) => `export default ${JSON.stringify(text)};`;

/** The one stylesheet as text: what the build does with its imports, without a build. */
export function styles(file = join(orbit, "src/ui/styles.css")): string {
  return readFileSync(file, "utf8").replace(/@import "(.+?)";/g, (_, name: string) => styles(join(dirname(file), name)));
}

function sourceOf(name: string, asked: string): { readonly type: string; readonly body: string } {
  const { file, type } = fileOf(name);
  let body: string = name === "/styles.css" ? styles() : readFileSync(file, "utf8");
  if (asked === "?text") return { type: "text/javascript", body: asText(body) };
  if (extname(file) === ".ts") body = stripTypeScriptTypes(body);
  if (type === "text/javascript") body = body.replace(/((?:from|import)\s*)(["'])([^"'./][^"']*)\2/g, (all, start: string, quote: string, key: string) => packages[key] || given[key] ? `${start}${quote}${given[key] ?? `/npm/${key}`}${quote}` : all);
  return { type, body };
}

/**
 * Our sources as a browser takes them: types stripped, packages by address, nothing bundled. The server alone doesn't keep a program running, `stay` does.
 * A run of tests asks for the same hundreds of files again for each page: both this server and its browser keep them, unless somebody edits meanwhile.
 */
export async function serve({ edited = false } = {}) {
  const kept = new Map<string, ReturnType<typeof sourceOf>>();
  const server = createServer((request, response) => {
    const { pathname, search } = new URL(request.url ?? "/", "http://orbit"), key = pathname + (search === "?text" ? search : "");
    response.setHeader("access-control-allow-origin", "*");
    response.setHeader("cache-control", edited ? "no-store" : "max-age=86400, immutable");
    try {
      const source = kept.get(key) ?? sourceOf(decodeURIComponent(pathname), search);
      if (!edited) kept.set(key, source);
      response.setHeader("content-type", source.type).end(source.body);
    } catch (error) {
      response.writeHead(404, { "cache-control": "no-store" }).end(String(error));
    }
  });
  await new Promise<void>((done, fail) => server.once("error", fail).listen(0, "127.0.0.1", done));
  server.unref();
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return { url: `http://127.0.0.1:${address.port}`, stay: () => { server.ref(); }, close: () => { server.closeAllConnections(); server.close(); } };
}

if (import.meta.main) {
  const { url, stay } = await serve({ edited: true });
  stay();
  console.log(`${url}/test/ui/gallery/index.html`);
}
