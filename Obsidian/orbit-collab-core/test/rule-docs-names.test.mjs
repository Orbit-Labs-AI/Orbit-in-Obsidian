import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { archiveFiles, checkDocs, codeOf, documents, isRetiredPluginDoc, markdown, PROVENANCE_LEDGER_DOCS, read, repoFiles } from "./helpers/docs.mjs";

const sourceFile = file => /\.(?:[cm]?[jt]s|css|json|sh|ps1|command|cmd|ya?ml)$/.test(file)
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

const allowsVersionStrings = file => /^(?:README|THIRD_PARTY_NOTICES|ROADMAP)(?:\.zh-CN)?\.md$|^docs\/(?:install|update|faq|releases|team|maintainers)(?:\.zh-CN)?\.md$|^docs\/release-notes\//.test(file)
  || (isRetiredPluginDoc(file) && /(?:^|\/)README(?:\.zh-CN)?\.md$/.test(file));

function nameSites(file, text, missing) {
  const sites = [];
  const skipBuilds = allowsVersionStrings(file);
  let older = 0;
  for (const row of markdown(text)) {
    if (row.depth && row.depth <= older) older = 0;
    if (/^(?:Older builds|旧版本)$/i.test(row.heading)) older = row.depth;
    if (!older && !skipBuilds) {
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

describe("names in active pages outside the changelogs", () => {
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

  it("allows build numbers only on pages that keep them current and still rejects invented names there", () => {
    const check = nameIndex(["src/known.js"], () => "const known = 1;");
    const line = "This is 0.1.0-dev.24 and `known` plus `gone.js`.";
    const keys = (file, text) => nameSites(file, text, check).map(site => site.key);
    for (const file of [
      "README.md", "README.zh-CN.md", "THIRD_PARTY_NOTICES.md", "ROADMAP.zh-CN.md",
      "docs/install.md", "docs/install.zh-CN.md", "docs/update.md", "docs/update.zh-CN.md",
      "docs/faq.md", "docs/faq.zh-CN.md", "docs/releases.md", "docs/releases.zh-CN.md",
      "docs/team.md", "docs/team.zh-CN.md", "docs/maintainers.md", "docs/maintainers.zh-CN.md",
      "docs/release-notes/0.1.0-dev.24.md", "docs/release-notes/0.1.0-dev.24.zh-CN.md",
    ]) {
      assert.deepEqual(keys(file, line), ["unknown file: gone.js"], file);
    }
    for (const file of ["docs/README.md", "docs/README.zh-CN.md", "docs/wiki/overview.md", "docs/wiki/overview.zh-CN.md", "docs/architecture.md", "docs/privacy.md", "AGENTS.md"]) {
      assert.ok(keys(file, line).includes("build outside Older builds: 0.1.0-dev.24"), file);
    }
  });

  const badgeVersionSites = (files, readPage, version) => {
    const sites = [];
    for (const file of files) {
      let found = false;
      for (const [index, line] of readPage(file).split(/\r?\n/).entries()) {
        for (const tag of line.matchAll(/<img\b[^>]*>/gi)) {
          const attrs = {};
          for (const a of tag[0].matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? "";
          const src = attrs.src ?? "";
          const match = /img\.shields\.io\/badge\/version-([A-Za-z0-9._-]+?)-([0-9a-f]{3,8})(?:\?|#|$)/i.exec(src);
          if (!match) continue;
          found = true;
          const shown = match[1].replaceAll("__", "_").replaceAll("--", "-");
          if (shown !== version) sites.push({ file, line: index + 1, key: `badge version: ${shown} / manifest ${version}` });
          if (!(attrs.alt ?? "").includes(version)) sites.push({ file, line: index + 1, key: `badge alt lacks ${version}: ${attrs.alt ?? ""}` });
        }
      }
      if (!found) sites.push({ file, line: 1, key: "missing version badge" });
    }
    return sites;
  };

  it("requires both READMEs to show the manifest version in the version badge", () => {
    const version = "0.1.0-dev.24";
    const goodEn = '<a href="Obsidian/orbit/manifest.json"><img alt="Version 0.1.0-dev.24" src="https://img.shields.io/badge/version-0.1.0--dev.24-c4963a?style=flat-square"></a>';
    const goodZh = goodEn.replace("Version", "版本");
    const keys = sample => badgeVersionSites(Object.keys(sample), file => sample[file], version).map(site => site.key);
    assert.deepEqual(keys({ "README.md": goodEn, "README.zh-CN.md": goodZh }), []);
    assert.deepEqual(keys({ "README.md": goodEn.replace("--dev.24", "--dev.23"), "README.zh-CN.md": goodZh }), ["badge version: 0.1.0-dev.23 / manifest 0.1.0-dev.24"]);
    assert.deepEqual(keys({
      "README.md": '<img alt="Development build" src="https://img.shields.io/badge/build-development-5f6b6f?style=flat-square">',
      "README.zh-CN.md": '<img alt="版本" src="https://img.shields.io/badge/version-0.1.0--dev.24-c4963a?style=flat-square">',
    }), ["missing version badge", "badge alt lacks 0.1.0-dev.24: 版本"]);
  });

  it("both READMEs show the version in Obsidian/orbit/manifest.json in their version badge", t => {
    const version = JSON.parse(read("Obsidian/orbit/manifest.json")).version;
    checkDocs(t, "badge", badgeVersionSites(["README.md", "README.zh-CN.md"], read, version));
  });

  it("backticked names occur in the source or a test and builds appear only under Older builds", t => {
    const missing = nameIndex([...repoFiles, ...archiveFiles], read);
    checkDocs(t, "names", documents.filter(file => !file.startsWith("docs/reference/") && !PROVENANCE_LEDGER_DOCS.has(file)).flatMap(file => nameSites(file, read(file), missing)));
  });
});
