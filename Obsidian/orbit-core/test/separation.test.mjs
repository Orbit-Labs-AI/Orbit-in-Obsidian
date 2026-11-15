import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BANNED = /\b(?:teams?|teammates?|collaborat\w*|members?|assignees?|assigned|owners?|authors?|mentions?|mentioned|permissions?|decisions?|votes?|voting|comments?|maintainers?|admins?)\b|团队|协作|成员|负责人|所有者|作者|提及|权限|决策|投票|评论|讨论|分配|与我相关|维护者|管理员/i;
const BANNED_CODE = /\bCollaboration\b|\bcollaboration\b|orbit-identity-text-width/;

async function collectFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await collectFiles(full)));
    else out.push(full);
  }
  return out;
}

describe("Orbit Personal separation boundary in orbit-core", () => {
  it("contains zero child_process imports and zero Collab-only wording in Personal-bundleable modules & styles", async () => {
    const personalDirs = ["runtime", "storage", "stats", "markdown", "ui", "tasks", "split-explorer", "locales/shared", "locales/personal"];
    const jsViolations = [];
    for (const relDir of personalDirs) {
      for (const file of await collectFiles(path.join(coreRoot, relDir))) {
        if (!file.endsWith(".js") && !file.endsWith(".mjs")) continue;
        const code = await readFile(file, "utf8");
        const rel = path.relative(coreRoot, file);
        if (code.includes("child_process")) {
          jsViolations.push(`${rel}: references child_process`);
        }
        if (BANNED_CODE.test(code)) {
          jsViolations.push(`${rel}: references Collab-only folder or storage key`);
        }
        if (relDir.startsWith("locales/")) {
          for (const match of code.matchAll(/^\s*(["'])((?:\\.|(?!\1).)*)\1\s*:\s*(["'])((?:\\.|(?!\3).)*)\3/gm)) {
            const hit = [match[2], match[4]].find(text => BANNED.test(text));
            if (hit) jsViolations.push(`${rel}: banned locale wording "${hit}"`);
          }
        } else {
          for (const match of code.matchAll(/\bt\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g)) {
            if (BANNED.test(match[2])) jsViolations.push(`${rel}: t(${match[1]}${match[2]}${match[1]})`);
          }
        }
      }
    }
    assert.deepEqual(jsViolations, []);

    const styleViolations = [];
    for (const file of await collectFiles(path.join(coreRoot, "styles"))) {
      if (!file.endsWith(".css") || path.basename(file) === "collab-people.css") continue;
      const css = await readFile(file, "utf8");
      const rel = path.relative(coreRoot, file);
      if (BANNED.test(css)) styleViolations.push(rel);
    }
    assert.deepEqual(styleViolations, []);
  });
});
