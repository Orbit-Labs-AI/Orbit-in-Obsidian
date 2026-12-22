import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { checkDocs, codeOf, documents, markdown, read, repoFiles } from "./helpers/docs.mjs";

const sourceFile = file => /\.(?:[cm]?js|css|json|sh|ps1|command|cmd|ya?ml)$/.test(file)
  && !/(?:^|\/)(?:main\.js|docs-allowlist\.json)$|\/(?:allowlists|locales\/personal)\//.test(file);
const filename = /^(?:[\w@.-]+\/)*[\w@.-]+\.(?:[cm]?js|css|sh|ps1|cmd|command|ya?ml|json|md)$/;
const builds = /(?<![\d.])(?:v?(?:0\.\d+\.\d+(?:-dev\.\d+)?|\d+\.\d+\.\d+-dev\.\d+)|dev\.\d+)(?![\d.]?\d)/gi;

function nameIndex(files, readFile) {
  const words = new Set(), names = new Set(), literals = new Set(), paths = new Set();
  for (const file of files) {
    const parts = file.split("/");
    for (let i = 0; i < parts.length; i++) paths.add(parts.slice(i).join("/"));
    if (!sourceFile(file)) continue;
    const source = readFile(file);
    for (const word of source.match(/[A-Za-z_$][\w$]*/g) ?? []) words.add(word);
    for (const name of source.match(/[\w@$.-]+(?:[/:][\w@$.-]+)*/g) ?? []) {
      if (/[.:/-]/.test(name)) names.add(name);
      if (name.includes("/")) names.add(name.split("/").at(-1));
      if (name.startsWith(".orbit-")) names.add(name.slice(1));
    }
    for (const match of source.matchAll(/["'`]([-\w:.]+)(?:["'`]|\$\{)/g)) literals.add(match[1]);
  }
  return token => {
    const name = token.trim();
    if (names.has(name) || words.has(name)) return;
    if (/^orbit[-\w]*:[a-z][-\w]*$/.test(name)) {
      const [owner, event] = name.split(":");
      if (literals.has("orbit-") && literals.has(name.slice("orbit-".length))) return;
      if ((literals.has(owner) || literals.has(`${owner}:`)) && literals.has(event)) return;
      return "event";
    }
    if (filename.test(name)) {
      if (paths.has(name.replace(/^(?:\.\.?\/)+/, ""))) return;
      if (/\.json$/.test(name) && (names.has(name.replace(/^\.git\//, "")) || name.split("/").every(part => literals.has(part)))) return;
      return "file";
    }
    const call = /^(?:[\w$]+\??\.)*([A-Za-z_$][\w$]*)\(.*\)$/.exec(name);
    if (call) return words.has(call[1]) ? null : "function";
    if (/^orbit[-_][\w-]+$/.test(name)) return "key";
    if (/^[a-z][\w-]*(?:\.[a-zA-Z][\w-]*)+$/.test(name)) {
      const last = name.split(".").at(-1);
      return words.has(last) || names.has(last) ? null : "key";
    }
    if (/^(?:[A-Z][A-Z0-9_]+|[A-Za-z]+[A-Z_]\w*)$/.test(name)) return "identifier";
  };
}

function nameSites(file, text, missing) {
  if (file === "Obsidian/orbit-collab-core/CONTRACT.md") return [];
  const sites = [];
  let older = 0;
  for (const row of markdown(text)) {
    if (row.depth && row.depth <= older) older = 0;
    if (/^(?:Older builds|旧版本)$/i.test(row.heading)) older = row.depth;
    if (!older) {
      for (const [build] of (row.code ?? row.text).replace(/\]\([^)]*\)/g, "]").matchAll(builds)) {
        sites.push({ file, line: row.line, key: `build outside Older builds: ${build}` });
      }
    }
    for (const token of codeOf(row.text)) {
      const kind = missing(token);
      if (kind) sites.push({ file, line: row.line, key: `unknown ${kind}: ${token}` });
    }
  }
  return sites;
}

describe("names in active pages outside the changelogs and the legacy Team contract", () => {
  it("finds planted stale files, calls, events, keys, constants, error codes and builds, but accepts tests and assembled events", () => {
    const source = {
      "src/known.js": "const prefix = 'orbit-demo:', part = 'ready', start = 'orbit-', rest = 'demo:changed';",
      "test/sample.test.mjs": "testOnly(); const TEST_ONLY = 'orbit-demo:tested';",
      "dist/main.js": "staleCall();",
    };
    const check = nameIndex(Object.keys(source), file => source[file]);
    const sample = [
      "`known.js` `testOnly()` `TEST_ONLY` `orbit-demo:tested` `orbit-demo:ready` `orbit-demo:changed`",
      "`gone.js` `api.staleCall()` `orbit-demo:removed` `orbit-old-key` `oldFlag` `NO_SUCH_ERROR`",
      "## Older builds", "0.1.0-dev.1", "### Migration", "dev.2", "## Rules", "0.1.0-dev.3",
      "## 旧版本", "0.1.0", "## 记录", "dev.4", "```js", "`notAName`", "```",
    ].join("\n");
    assert.deepEqual(nameSites("sample.md", sample, check).map(site => site.key), [
      "unknown file: gone.js", "unknown function: api.staleCall()", "unknown event: orbit-demo:removed",
      "unknown key: orbit-old-key", "unknown identifier: oldFlag", "unknown identifier: NO_SUCH_ERROR",
      "build outside Older builds: 0.1.0-dev.3", "build outside Older builds: dev.4",
    ]);
  });

  it("only the legacy Team contract can retain historical names and builds outside Older builds", () => {
    const sample = "`oldField` 0.1.0-dev.1";
    const check = nameIndex([], () => "");
    assert.deepEqual(nameSites("Obsidian/orbit-collab-core/CONTRACT.md", sample, check), []);
    assert.deepEqual(nameSites("docs/CONTRACT.md", sample, check).map(site => site.key), [
      "build outside Older builds: 0.1.0-dev.1", "unknown identifier: oldField",
    ]);
  });

  it("backticked names occur in the source or a test and builds appear only under Older builds", t => {
    const missing = nameIndex(repoFiles, read);
    checkDocs(t, "names", documents.flatMap(file => nameSites(file, read(file), missing)));
  });
});
