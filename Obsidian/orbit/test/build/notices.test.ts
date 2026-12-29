import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { APPROVED_LICENSES } from "../../scripts/licenses.ts";
import { buildPlugin, checkPlugin, compileBundle } from "../../scripts/build.ts";
import {
  collectBundledPackages,
  collectLockfilePackages,
  formatBanner,
  generateNotices,
  renderNotices,
  renderNoticesMarkdown,
  verifyNotices,
  verifyNoticesMarkdown,
} from "../../scripts/notices.ts";
import { fixture, pluginManifest } from "./fixture.ts";

const mitBody = [
  "Permission is hereby granted, free of charge, to any person obtaining a copy",
  'of this software and associated documentation files (the "Software"), to deal',
  "in the Software without restriction, including without limitation the rights",
  "to use, copy, modify, merge, publish, distribute, sublicense, and/or sell",
  "copies of the Software, and to permit persons to whom the Software is",
  "furnished to do so, subject to the following conditions:",
  "",
  "The above copyright notice and this permission notice shall be included in all",
  "copies or substantial portions of the Software.",
  "",
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
  "IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,",
  "FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE",
  "AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER",
  "LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,",
  "OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE",
  "SOFTWARE.",
].join("\n");

const iscBody = [
  "Permission to use, copy, modify, and/or distribute this software for any",
  "purpose with or without fee is hereby granted, provided that the above",
  "copyright notice and this permission notice appear in all copies.",
  "",
  'THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH',
  "REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY",
  "AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,",
  "INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM",
  "LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR",
  "OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR",
  "PERFORMANCE OF THIS SOFTWARE.",
].join("\n");

const apacheLicense = readFileSync(
  new URL("../../scripts/notices/Apache-2.0.txt", import.meta.url),
  "utf8",
);

test("bundled main, worker, scoped, and nested packages are detected while external, type-only, tree-shaken, and unused packages are excluded", async t => {
  const root = fixture(t, {
    "manifest.json": pluginManifest,
    "src/main.ts": [
      'import "obsidian";',
      'import "@codemirror/view";',
      'import type { UnusedType } from "type-only-pkg";',
      'import { used } from "used-main/sub";',
      'import { shaken } from "tree-shaken-pkg";',
      'export type T = UnusedType;',
      'export const answer = used();',
      'void (false && shaken());',
    ].join("\n"),
    "src/workers/job.ts": [
      'import { run } from "@acme/worker-pkg";',
      'postMessage(run());',
    ].join("\n"),
    "node_modules/used-main/package.json": JSON.stringify({
      name: "used-main",
      version: "1.2.3",
      license: "MIT",
      repository: "example/used-main",
    }),
    "node_modules/used-main/LICENSE": `MIT License\n\nCopyright (c) 2025 Main Author\n\n${mitBody}\n`,
    "node_modules/used-main/sub/package.json": JSON.stringify({
      name: "used-main-sub",
      private: true,
      main: "./index.js",
    }),
    "node_modules/used-main/sub/index.js": 'import { helper } from "nested-dep"; export const used = () => helper() + 1;',
    "node_modules/used-main/node_modules/nested-dep/package.json": JSON.stringify({
      name: "nested-dep",
      version: "0.4.0",
      license: "MIT",
      homepage: "https://nested.example.invalid",
    }),
    "node_modules/used-main/node_modules/nested-dep/LICENSE": `Copyright (c) 2024 Nested Dev\n\n${mitBody}\n`,
    "node_modules/used-main/node_modules/nested-dep/index.js": "export const helper = () => 41;",
    "node_modules/@acme/worker-pkg/package.json": JSON.stringify({
      name: "@acme/worker-pkg",
      version: "0.5.0",
      license: "MIT",
      author: "Worker Author",
      repository: { type: "git", url: "git+https://github.com/acme/worker-pkg.git", directory: "packages/worker" },
    }),
    "node_modules/@acme/worker-pkg/index.js": "export const run = () => 'ok';",
    "node_modules/type-only-pkg/package.json": JSON.stringify({ name: "type-only-pkg", version: "1.0.0", license: "MIT" }),
    "node_modules/type-only-pkg/index.d.ts": "export type UnusedType = string;",
    "node_modules/tree-shaken-pkg/package.json": JSON.stringify({
      name: "tree-shaken-pkg",
      version: "1.0.0",
      license: "MIT",
      sideEffects: false,
    }),
    "node_modules/tree-shaken-pkg/index.js": "export const shaken = () => 'dead';",
    "node_modules/unused-dep/package.json": JSON.stringify({ name: "unused-dep", version: "9.9.9", license: "GPL-3.0-only" }),
    "node_modules/unused-dep/index.js": "export const neverImported = true;",
    "node_modules/obsidian/package.json": JSON.stringify({ name: "obsidian", version: "1.0.0", license: "MIT" }),
    "node_modules/obsidian/index.js": "export const host = true;",
  });

  const { metafiles } = await compileBundle(root);
  const packages = collectBundledPackages(root, metafiles);
  assert.deepEqual(
    packages.map(pkg => `${pkg.name}@${pkg.version}`),
    ["@acme/worker-pkg@0.5.0", "nested-dep@0.4.0", "used-main@1.2.3"],
  );
  assert.equal(packages[0]?.author, "Worker Author");
  assert.equal(packages[0]?.source, "https://github.com/acme/worker-pkg (packages/worker)");
  assert.deepEqual(packages[2]?.copyright, ["Copyright (c) 2025 Main Author"]);
  assert.equal(packages[2]?.source, "https://github.com/example/used-main");
});

test("missing or stale THIRD_PARTY_NOTICES.txt fails verification with actionable diagnostics while matching file passes", async t => {
  const root = fixture(t, {
    "manifest.json": pluginManifest,
    "src/main.ts": 'import { greet } from "alpha"; export const out = greet();',
    "node_modules/alpha/package.json": JSON.stringify({ name: "alpha", version: "1.0.0", license: "MIT" }),
    "node_modules/alpha/LICENSE": `MIT License\n\nCopyright (c) 2025 Alpha\n\n${mitBody}\n`,
    "node_modules/alpha/index.js": "export const greet = () => 'hi';",
  });

  const { metafiles } = await compileBundle(root);
  assert.throws(
    () => verifyNotices(root, metafiles, { staticEntries: [] }),
    /THIRD_PARTY_NOTICES\.txt is missing.*npm run notices/,
  );

  const expected = renderNotices([], collectBundledPackages(root, metafiles));
  const noticePath = join(root, "THIRD_PARTY_NOTICES.txt");
  writeFileSync(noticePath, expected);
  verifyNotices(root, metafiles, { staticEntries: [] });

  writeFileSync(noticePath, expected.replace("1. alpha@1.0.0", "1. beta@2.0.0"));
  assert.throws(
    () => verifyNotices(root, metafiles, { staticEntries: [] }),
    error => {
      const msg = String(error);
      return msg.includes("missing: alpha@1.0.0") && msg.includes("extra: beta@2.0.0") && msg.includes("npm run notices");
    },
  );

  writeFileSync(noticePath, expected.replace("Copyright (c) 2025 Alpha", "Copyright (c) 2024 Alpha"));
  assert.throws(
    () => verifyNotices(root, metafiles, { staticEntries: [] }),
    /differs at line \d+.*npm run notices/,
  );

  rmSync(noticePath);
  const cli = fileURLToPath(new URL("../../scripts/notices.ts", import.meta.url));
  const missingRun = spawnSync(process.execPath, [cli, "--check", "--dir", root], { encoding: "utf8" });
  assert.equal(missingRun.status, 1);
  assert.match(missingRun.stderr, /THIRD_PARTY_NOTICES\.txt is missing/);
  assert.doesNotMatch(missingRun.stderr, /^\s+at\s+/m);

  await assert.rejects(checkPlugin(root), /THIRD_PARTY_NOTICES\.txt is missing/);
  const writeRun = spawnSync(process.execPath, [cli, "--dir", root], { encoding: "utf8" });
  assert.equal(writeRun.status, 0, writeRun.stderr);
  const okRun = spawnSync(process.execPath, [cli, "--check", "--dir", root], { encoding: "utf8" });
  assert.equal(okRun.status, 0, okRun.stderr);
  const { files: checkedFiles } = await checkPlugin(root);
  assert.ok(checkedFiles.has("main.js"));
  writeFileSync(noticePath, readFileSync(noticePath, "utf8").replace("alpha@1.0.0", "stale@0.0.1"));
  await assert.rejects(checkPlugin(root), /THIRD_PARTY_NOTICES\.txt is out of date.*missing: alpha@1\.0\.0/);
});

test("Apache-2.0 NOTICE inclusion, copyright preservation, SPDX deduplication, custom license retention, and banner escaping", async t => {
  const bsdCustom = [
    "Copyright (c) 2024 Special Org",
    "",
    "Redistribution and use in source and binary forms, with or without modification,",
    "are permitted provided that the following conditions are met:",
    "1. Neither the name of Special Org nor its contributors may be used to endorse.",
  ].join("\n");

  const root = fixture(t, {
    "manifest.json": pluginManifest,
    "src/main.ts": [
      'import { a } from "apache-sdk";',
      'import { b } from "mit-one";',
      'import { c } from "mit-two";',
      'import { d } from "isc-one";',
      'import { e } from "isc-two";',
      'import { f } from "bsd-custom";',
      'export const run = () => [a(), b(), c(), d(), e(), f()];',
    ].join("\n"),
    "node_modules/apache-sdk/package.json": JSON.stringify({
      name: "apache-sdk",
      version: "2.1.0",
      license: "Apache-2.0",
      repository: "https://github.com/example/apache-sdk.git",
    }),
    "node_modules/apache-sdk/LICENSE": `${apacheLicense}\n\n   APPENDIX: How to apply the Apache License to your work.\n\n   Copyright [yyyy] [name of copyright owner]\n`,
    "node_modules/apache-sdk/NOTICE": "Apache SDK\nCopyright 2025 Apache SDK Contributors\nContains comment token */ and **/ and /**/ safely.\n",
    "node_modules/apache-sdk/index.js": "export const a = () => 'a';",
    "node_modules/mit-one/package.json": JSON.stringify({ name: "mit-one", version: "1.0.0", license: "MIT" }),
    "node_modules/mit-one/LICENSE": `The MIT License (MIT)\n\nCopyright (c) 2020 One Corp\n\n${mitBody}\n`,
    "node_modules/mit-one/index.js": "export const b = () => 'b';",
    "node_modules/mit-two/package.json": JSON.stringify({ name: "mit-two", version: "2.0.0", license: "MIT" }),
    "node_modules/mit-two/License": `Copyright (c) 2011:\nAlice Example\nBob Example\n\n ${mitBody.replaceAll("\n", "\n ")}\n`,
    "node_modules/mit-two/index.js": "export const c = () => 'c';",
    "node_modules/isc-one/package.json": JSON.stringify({ name: "isc-one", version: "1.0.0", license: "ISC" }),
    "node_modules/isc-one/LICENSE": `ISC License\n\nCopyright (c) 2023 ISC One\n\n${iscBody}\n`,
    "node_modules/isc-one/index.js": "export const d = () => 'd';",
    "node_modules/isc-two/package.json": JSON.stringify({ name: "isc-two", version: "1.0.0", license: "ISC" }),
    "node_modules/isc-two/LICENSE": `Copyright (c) 2024 ISC Two\n\n${iscBody}\n`,
    "node_modules/isc-two/index.js": "export const e = () => 'e';",
    "node_modules/bsd-custom/package.json": JSON.stringify({ name: "bsd-custom", version: "1.0.0", license: "BSD-3-Clause" }),
    "node_modules/bsd-custom/LICENSE": `${bsdCustom}\n`,
    "node_modules/bsd-custom/index.js": "export const f = () => 'f';",
  });

  const text = await generateNotices(root, { staticEntries: [] });
  assert.match(text, /Apache SDK Contributors/);
  assert.match(text, /Contains comment token \*\/ and \*\*\/ and \/\*\*\/ safely\./);
  assert.match(text, /Copyright \(c\) 2020 One Corp/);
  assert.match(text, /Copyright \(c\) 2011:\n\s+Alice Example\n\s+Bob Example/);
  assert.match(text, /Copyright \(c\) 2023 ISC One/);
  assert.match(text, /Copyright \(c\) 2024 ISC Two/);
  assert.match(text, /Neither the name of Special Org/);

  assert.equal([...text.matchAll(/=== MIT ===/g)].length, 1);
  assert.equal([...text.matchAll(/=== Apache-2\.0 ===/g)].length, 1);
  assert.equal([...text.matchAll(/=== ISC ===/g)].length, 1);
  assert.equal([...text.matchAll(/Permission is hereby granted, free of charge/g)].length, 1);
  assert.equal([...text.matchAll(/Permission to use, copy, modify, and\/or distribute/g)].length, 1);

  const banner = formatBanner(text);
  assert.ok(banner.startsWith("/*!\n"));
  assert.equal(banner.indexOf("*/"), banner.length - 2);
  assert.match(banner, /Contains comment token \* \/ and \*\* \/ and \/\*\* \/ safely\./);

  writeFileSync(join(root, "THIRD_PARTY_NOTICES.txt"), text);
  const files = await buildPlugin(root);
  const mainJs = files.get("main.js")!.toString("utf8");
  assert.ok(mainJs.startsWith("/*!\n"));
  const context = { module: { exports: {} as { run: () => string[] } } };
  runInNewContext(mainJs, context);
  assert.deepEqual(Array.from(context.module.exports.run()), ["a", "b", "c", "d", "e", "f"]);
});

test("missing or unapproved bundled package licenses fail clearly and stay aligned with ci-plan", async t => {
  for (const [label, license, expected] of [
    ["missing", undefined, /no license/i],
    ["unapproved", "AGPL-3.0-only", /unapproved license.*AGPL-3\.0-only/i],
    ["compound-unapproved", "(MIT OR GPL-3.0-only)", /unapproved license/i],
  ] as const) {
    const pkg: Record<string, unknown> = { name: "bad-pkg", version: "1.0.0" };
    if (license !== undefined) pkg.license = license;
    const root = fixture(t, {
      "manifest.json": pluginManifest,
      "src/main.ts": 'import { x } from "bad-pkg"; export const y = (n: number) => x(n);',
      "node_modules/bad-pkg/package.json": JSON.stringify(pkg),
      "node_modules/bad-pkg/index.js": "export function x(n) { return n + 1; }",
    });
    const { metafiles } = await compileBundle(root);
    assert.throws(() => collectBundledPackages(root, metafiles), expected, label);
  }

  for (const ok of ["MIT", "ISC", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "CC0-1.0", "BlueOak-1.0.0", "Unlicense"]) {
    assert.ok(APPROVED_LICENSES.has(ok), ok);
  }
});

test("notice generation is byte-identical across repeated runs and distinct working directories without leaking paths", async t => {
  const makeFiles = () => ({
    "manifest.json": pluginManifest,
    "src/main.ts": 'import { b } from "zeta"; import { a } from "alpha"; export const out = [a(), b()];',
    "node_modules/zeta/package.json": JSON.stringify({ name: "zeta", version: "2.0.0", license: "MIT", author: "Zeta Dev" }),
    "node_modules/zeta/index.js": "export const b = () => 2;",
    "node_modules/alpha/package.json": JSON.stringify({ name: "alpha", version: "1.0.0", license: "MIT" }),
    "node_modules/alpha/LICENSE": `Copyright (c) 2025 Alpha\n\n${mitBody}\n`,
    "node_modules/alpha/index.js": "export const a = () => 1;",
  });
  const firstRoot = fixture(t, makeFiles());
  const secondRoot = fixture(t, makeFiles());

  const run1 = await generateNotices(firstRoot);
  const run2 = await generateNotices(firstRoot);
  const run3 = await generateNotices(secondRoot);

  assert.equal(run1, run2);
  assert.equal(run1, run3);
  assert.ok(!run1.includes(firstRoot));
  assert.ok(!run1.includes(secondRoot));
});

test("the real Obsidian/orbit bundle notices match THIRD_PARTY_NOTICES.txt and include bundled dependencies and static data", async () => {
  const orbitRoot = fileURLToPath(new URL("../..", import.meta.url));
  const { metafiles } = await compileBundle(orbitRoot);
  const packages = collectBundledPackages(orbitRoot, metafiles);
  const names = new Set(packages.map(pkg => pkg.name));

  for (const bundled of ["@earendil-works/pi-durable", "@earendil-works/pi-ai", "partial-json", "preact", "@preact/signals", "docx"]) {
    assert.ok(names.has(bundled), `Expected bundled package ${bundled}`);
  }
  for (const excluded of ["obsidian", "@codemirror/view", "typescript", "esbuild", "@types/node", "@google/genai"]) {
    assert.ok(!names.has(excluded), `Expected excluded package ${excluded}`);
  }

  verifyNotices(orbitRoot, metafiles);
  const text = readFileSync(join(orbitRoot, "THIRD_PARTY_NOTICES.txt"), "utf8");
  assert.match(text, /Unicode Character Database — Unihan/);
  assert.match(text, /UNICODE LICENSE V3/);
  assert.match(text, /opencc-js/);
  assert.match(text, /opencc-data/);
  assert.equal([...text.matchAll(/=== Apache-2\.0 ===/g)].length, 1);
  assert.equal([...text.matchAll(/=== MIT ===/g)].length, 1);

  const repoRoot = fileURLToPath(new URL("../../../..", import.meta.url));
  const mdResult = verifyNoticesMarkdown(repoRoot, orbitRoot, metafiles);
  assert.ok(mdResult.lockfileEntries >= mdResult.uniquePackages);
  assert.ok(mdResult.uniquePackages >= packages.length);
});

test("markdown third-party notices detect missing or stale generated files and match lockfile metadata", t => {
  const repoRoot = fixture(t, {
    "package-lock.json": JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { name: "sample" },
        "node_modules/alpha": { version: "1.0.0", license: "MIT" },
        "node_modules/beta": { version: "2.0.0", license: "Apache-2.0", dev: true },
        "node_modules/alpha/node_modules/beta": { version: "2.0.0", license: "Apache-2.0", dev: false },
      },
    }),
  });
  const bundled = [{ name: "alpha", version: "1.0.0", license: "MIT", source: "https://example.invalid/alpha", copyright: ["Copyright 2026 Example"] }];
  const lockfile = collectLockfilePackages(repoRoot, bundled);
  assert.equal(lockfile.totalEntries, 3);
  assert.equal(lockfile.packages.length, 2);
  assert.equal(lockfile.packages.find(pkg => pkg.name === "beta")?.dev, false);
  const en = renderNoticesMarkdown([], bundled, lockfile, "en");
  const zh = renderNoticesMarkdown([], bundled, lockfile, "zh");
  assert.match(en, /Resolved entries in `package-lock\.json` \| 3/);
  assert.match(zh, /解析条目总数 \| 3/);
  assert.match(en, /\`beta\` \| \`2\.0\.0\` \| \`Apache-2\.0\` \| unbundled runtime/);
});
