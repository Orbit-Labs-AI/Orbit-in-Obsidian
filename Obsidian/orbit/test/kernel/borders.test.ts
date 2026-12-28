import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { test } from "node:test";
import { cardPart } from "../kit/world/contracts/cards.ts";
import { commentPart } from "../kit/world/contracts/comments.ts";
import { taskPart } from "../kit/world/contracts/tasks.ts";
import { entries, type Contract } from "../../src/kernel/index.ts";
import { modules } from "../kit/world/modules/index.ts";

const ROOT = join(import.meta.dirname, "../kit/world");
const KERNEL = join(import.meta.dirname, "../../src/kernel");
const sources = (dir: string) => readdirSync(dir, { recursive: true, encoding: "utf8" }).map(name => name.replaceAll("\\", "/")).filter(name => name.endsWith(".ts"));
const files = [...sources(ROOT), ...sources(KERNEL).map(name => "kernel/" + name)];
const text = (name: string): string => readFileSync(name.startsWith("kernel/") ? join(KERNEL, name.slice(7)) : join(ROOT, name), "utf8");

const MAY: Readonly<Record<string, readonly string[]>> = {
  kernel: ["kernel"], contracts: ["contracts", "kernel"], shared: ["shared", "contracts", "kernel"],
  modules: ["self", "shared", "contracts", "kernel"], platform: ["platform", "contracts", "kernel"],
};

test("no folder uses what it may not use, and a module never uses another module", () => {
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
});

test("time, chance, timers and the disk come only from the host", () => {
  const found = files.filter(name => MAY[name.split("/")[0]!] && !name.startsWith("platform/")).flatMap(name => [...text(name).matchAll(/\b(Date\.now|new Date\(\)|Math\.random|setTimeout|setInterval|requestAnimationFrame|performance\.now|localStorage|process|node:)\b/g)].map(([what]) => `${name}: ${what}`));
  deepStrictEqual(found, []);
});

test("every declaration can be read without starting anything, has one ID, and names its feature", () => {
  const contracts: readonly Contract[] = [taskPart, commentPart, cardPart], all = contracts.flatMap(entries);
  strictEqual(new Set(all.map(one => one.id)).size, all.length);
  deepStrictEqual(all.filter(one => !one.feature).map(one => one.id), [], "entries that nobody owns");
  for (const one of contracts) for (const operation of Object.values(one.operations ?? {})) ok(operation.id.startsWith(`${one.id}.`) && operation.input.json["type"] === "object", operation.id);
  deepStrictEqual(modules.map(one => one.of.id), contracts.map(one => one.id));
});

test("the kernel stays small", context => {
  const source = files.filter(name => name.startsWith("kernel/"));
  const lines = (names: string[]) => names.reduce((sum, name) => sum + text(name).split("\n").length - 1, 0);
  const implementation = lines(source.filter(name => !["kernel/index.ts", "kernel/declare.ts"].includes(name)));
  context.diagnostic(`${implementation} implementation lines; ${lines(source)} including declarations and exports`);
  ok(implementation <= 3350, `${implementation} implementation lines`);
});
