"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const base = path.resolve(__dirname, "../.."), plugin = path.join(base, "orbit-comments");

test("Comments has consistent initial metadata, a self-contained bundle and a syntax-valid installer", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(plugin, "manifest.json"))), pkg = JSON.parse(fs.readFileSync(path.join(plugin, "package.json")));
  assert.equal(manifest.id, "orbit-comments"); assert.match(manifest.version, /^\d+\.\d+\.\d+$/); assert.equal(pkg.version, manifest.version);
  assert.equal(pkg.license, "MIT"); assert.equal(manifest.isDesktopOnly, true); assert.equal(pkg.private, true);
  assert.equal(pkg.dependencies, undefined);
  const source = fs.readFileSync(path.join(plugin, "main.js"), "utf8"), module = { exports: {} };
  const host = new Proxy({}, { get: () => class {} });
  new Function("require", "module", "exports", source)(name => { if (name === "obsidian") return host; assert.ok(name.startsWith("node:"), name); return require(name); }, module, module.exports);
  assert.equal(typeof module.exports, "function"); assert.match(source, /Permission is hereby granted/);
  execFileSync("bash", ["-n", path.join(plugin, "install.sh")]);
  const css = fs.readFileSync(path.join(plugin, "styles.css"), "utf8");
  for (const required of ["orbit-comments-bubble", "orbit-comments-popover", "focus-visible"]) assert.ok(css.includes(required));
  assert.ok(css.includes("--discussion-depth"));
});

const slug = heading => heading.toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}_\-\s]/gu, "").replace(/\s/g, "-");
test("collaboration guides have reciprocal language links and existing local links/heading anchors", () => {
  const dirs = ["orbit-comments", "orbit-collab-core", "orbit-identity", "orbit-board", "orbit-decisions"];
  for (const dir of dirs) for (const name of ["README.md", "README.zh-CN.md", "CHANGELOG.md", "CHANGELOG.zh-CN.md"]) {
    const file = path.join(base, dir, name), text = fs.readFileSync(file, "utf8");
    assert.ok(text.includes(name.endsWith("zh-CN.md") ? `](${name.replace(".zh-CN", "")})` : `](${name.replace(".md", ".zh-CN.md")})`), file);
    for (const match of text.matchAll(/\[[^\]\n]*\]\(([^\s)]+)\)/g)) {
      const href = match[1]; if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
      const [relative, anchor] = href.split("#"), target = relative ? path.resolve(path.dirname(file), decodeURIComponent(relative)) : file;
      assert.ok(fs.existsSync(target), `${file}: ${href}`);
      if (anchor && target.endsWith(".md")) {
        const body = fs.readFileSync(target, "utf8");
        assert.ok([...body.matchAll(/^#{1,6}\s+(.+)$/gm)].some(heading => slug(heading[1]) === decodeURIComponent(anchor)), `${file}: missing anchor ${href}`);
      }
    }
  }
  const en = fs.readFileSync(path.join(plugin, "README.md"), "utf8"), zh = fs.readFileSync(path.join(plugin, "README.zh-CN.md"), "utf8");
  const commands = text => [...text.matchAll(/```sh\n([\s\S]*?)```/g)].map(match => match[1]);
  assert.deepEqual(commands(en), commands(zh));
});

test("RC-1: comments.js uses only static literal require() calls so bundler includes all lazy modules", () => {
  const src = fs.readFileSync(path.join(base, "orbit-collab-core", "comments.js"), "utf8");
  for (const m of src.matchAll(/\brequire\s*\(\s*([^)]+)\s*\)/g)) {
    assert.match(m[1].trim(), /^["'][^"']+["']$/, `dynamic require found: require(${m[1]})`);
  }
  for (const target of [
    "./agent-identity", "../orbit-core/collab/document-state", "./comment-origin",
    "../orbit-core/collab/anchor-follow", "./comment-selector", "./comment-read-model",
  ]) {
    assert.ok(src.includes(`require("${target}")`), `missing static require for ${target}`);
  }
});
