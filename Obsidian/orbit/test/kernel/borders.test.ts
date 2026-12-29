import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join, posix } from "node:path";
import { test } from "node:test";
import { cardPart } from "../kit/world/contracts/cards.ts";
import { commentPart } from "../kit/world/contracts/comments.ts";
import { taskPart } from "../kit/world/contracts/tasks.ts";
import type { Contract } from "../../src/kernel/index.ts";
import { modules } from "../kit/world/modules/index.ts";

const ROOT = join(import.meta.dirname, "../kit/world");
const KERNEL = join(import.meta.dirname, "../../src/kernel");
const sources = (dir: string) => readdirSync(dir, { recursive: true, encoding: "utf8" }).map(name => name.replaceAll("\\", "/")).filter(name => name.endsWith(".ts"));
const files = [...sources(ROOT), ...sources(KERNEL).map(name => "kernel/" + name)];
const text = (name: string): string => readFileSync(name.startsWith("kernel/") ? join(KERNEL, name.slice(7)) : join(ROOT, name), "utf8");

const MAY: Readonly<Record<string, readonly string[]>> = {
  kernel: ["kernel", "shared"], contracts: ["contracts", "kernel"], shared: ["shared", "contracts", "kernel"],
  modules: ["self", "shared", "contracts", "kernel"], platform: ["platform", "contracts", "kernel"],
};

test("no folder uses what it may not use, and a module never uses another module", context => {
  const found: string[] = [];
  for (const name of files) {
    const [layer, part] = name.split("/") as [string, string];
    if (!MAY[layer] || name === "modules/index.ts") continue;
    for (const [, , to] of [...text(name).matchAll(/^(import|export)\b[^"]*from "([^"]+)"/gm), ...text(name).matchAll(/(import)\("([^"]+)"\)/g)]) {
      if (!to!.startsWith(".")) { if (!name.startsWith("platform/desktop/")) found.push(`${name} → ${to}`); continue; }
      const [target, other] = posix.join(posix.dirname(name), to!).replace(/^.*src\/kernel\//, "kernel/").split("/") as [string, string];
      if (!MAY[layer].includes(layer === "modules" && target === "modules" && other === part ? "self" : target)) found.push(`${name} → ${to}`);
      if (layer !== "kernel" && target === "kernel" && other !== "index.ts") found.push(`${name} looks behind kernel/index.ts`);
    }
  }
  deepStrictEqual(found, []);
  const lines = files.filter(name => name.startsWith("kernel/")).reduce((sum, name) =>
    sum + stripTypeScriptTypes(text(name)).split("\n").filter(line => line.trim()).length, 0);
  context.diagnostic(`${lines} implementation lines`);
});

test("time, chance, timers and the disk come only from the host", () => {
  const found = files.filter(name => MAY[name.split("/")[0]!] && !name.startsWith("platform/")).flatMap(name => [...text(name).matchAll(/\b(Date\.now|new Date\(\)|Math\.random|setTimeout|setInterval|requestAnimationFrame|performance\.now|localStorage|process|node:)\b/g)].map(([what]) => `${name}: ${what}`));
  deepStrictEqual(found, []);
});

test("every declaration can be read without starting anything, has one ID, and names its feature", () => {
  const contracts: readonly Contract[] = [taskPart, commentPart, cardPart];
  const all = contracts.flatMap(({ collections = [], operations = {}, events = [], settings = [], gives = [], points = [] }) => [
    ...collections.map(({ id, feature }) => ({ id: "collection:" + id, feature })), ...Object.values(operations), ...events, ...settings, ...gives, ...points,
  ]);
  strictEqual(new Set(all.map(one => one.id)).size, all.length);
  deepStrictEqual(all.filter(one => !one.feature).map(one => one.id), [], "entries that nobody owns");
  for (const one of contracts) for (const operation of Object.values(one.operations ?? {})) ok(operation.id.startsWith(`${one.id}.`) && operation.input.json["type"] === "object", operation.id);
  deepStrictEqual(modules.map(one => one.of.id), contracts.map(one => one.id));
});
