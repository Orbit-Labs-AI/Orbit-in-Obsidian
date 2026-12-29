import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { API } from "typescript/sync";
import { workerEntries, workerShims } from "./build.ts";
import { circles } from "./craft/circles.ts";
import { copies, dozen } from "./craft/copies.ts";
import { lostEnds } from "./craft/ends.ts";
import { Reach, taken } from "./craft/reach.ts";
import type { Source, Spot } from "./craft/source.ts";
import { looseState, looseTypes } from "./craft/types.ts";
import { paths } from "./imports.ts";

const sitting = 700, step = 100, shown = 8;
const listFile = "scripts/craft.json", reasonFile = "scripts/craft-reasons.json";

const rules = {
  unreached: "nobody comes here, neither the product nor a test. Delete it, or land it with what calls it",
  copies: "the same dozen lines stand in two places. Keep one, in shared/, ui/ or the contract, and let both use it",
  circles: "files that load each other: who asks first decides whether Orbit starts. Move what both need into a file that loads neither, or make it import type",
  long: "beyond 700 lines. Move the second thing in it to a file of its own, or say in scripts/craft-reasons.json why it is one thing",
  ends: "whoever starts it has to end it. Give it to an owner (life.own, context.defer, stay.leaving) or bind it to a signal; wait with the clock of the kernel, not with a bare timer",
  types: "the compiler is silenced here. Let the type flow from the declaration, or narrow what is unknown with shape, a guard or a type parameter",
  state: "state at the top of a file belongs to nobody. Put it into the object that changes it",
} as const;
export type Rule = keyof typeof rules;
type Counts = Readonly<Record<string, number>>;
type Listed = Partial<Record<Rule, Counts>>;
type Reasons = Readonly<Record<string, string>>;
type Spots = Record<Rule | "waiting", readonly Spot[]>;

const names = Object.keys(rules) as Rule[];
const units: Partial<Record<Rule, (size: number) => number>> = {
  copies: lines => Math.floor(lines / dozen),
  long: lines => Math.ceil((lines - sitting) / step),
};
const sum = (all: Iterable<number>) => [...all].reduce((total, one) => total + one, 0);

function read<T extends object>(dir: string, name: string): Partial<T> {
  const file = join(dir, name);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
}

function entries(dir: string) {
  const roots = new Set(["src/main.ts", ...workerEntries(dir).map(file => file.split(sep).join("/")), ...workerShims.map(one => one.shim)]);
  return (file: string) => roots.has(file) || !file.startsWith("src/") || file.startsWith("src/contracts/") || /^src\/modules\/[^/]+\/features\.ts$/.test(file);
}

function look(dir: string): Spots {
  const api = new API();
  try {
    const { options } = api.parseConfigFile(resolve(import.meta.dirname, "../tsconfig.json"));
    const files = paths(dir, "{src,scripts,server}/**/*.ts").filter(file => !file.endsWith(".d.ts"));
    const program = api.createProgram(files.map(file => join(dir, file)), options), { checker } = program.getProject();
    const trees = api.batch(...files.map(file => program.getSourceFile.gen(join(dir, file))));
    const all: Source[] = files.map((file, i) => ({ file, tree: trees[i]! })), src = all.filter(one => one.file.startsWith("src/"));
    const reach = new Reach(all, entries(dir)), inSource = (one: Spot) => one.file.startsWith("src/");
    const tests = paths(dir, "test/**/*.{ts,mts,js,mjs}").flatMap(file => taken(file, readFileSync(join(dir, file), "utf8")));
    const missed = reach.missed(tests).filter(inSource), known = new Set(missed.map(one => `${one.file}:${one.line}:${one.what}`));
    return {
      unreached: missed,
      waiting: reach.missed().filter(one => inSource(one) && !known.has(`${one.file}:${one.line}:${one.what}`)),
      copies: copies(src),
      circles: circles(src),
      long: src.flatMap(({ file, tree }) => {
        const size = tree.text.trimEnd().split("\n").length;
        return size > sitting ? [{ file, line: 1, what: `${size} lines`, size }] : [];
      }),
      ends: lostEnds(api, checker, src),
      types: src.flatMap(looseTypes),
      state: looseState(checker, src),
    };
  } finally {
    api.close();
  }
}

function count(rule: Rule, spots: readonly Spot[]): Counts {
  const sizes = Map.groupBy(spots, one => one.file), unit = units[rule] ?? (size => size);
  return Object.fromEntries([...sizes].sort(([a], [b]) => a < b ? -1 : 1).map(([file, all]) => [file, unit(sum(all.map(one => one.size ?? 1)))]));
}

const areaOf = (file: string) => /^src\/(?:(?:modules|platform)\/[^/]+(?=\/)|[^/]+)/.exec(file)?.[0] ?? file;

/** What rose. Code may move: within a module, or out of a file that is gone. */
function risen(dir: string, now: Counts, listed: Counts): string[] {
  const areas = Map.groupBy(new Set([...Object.keys(now), ...Object.keys(listed)]), areaOf);
  let spare = 0, excess = 0;
  const up: string[] = [];
  for (const files of areas.values()) {
    const net = sum(files.map(file => (now[file] ?? 0) - (listed[file] ?? 0)));
    if (net > 0) {
      excess += net;
      up.push(...files.filter(file => (now[file] ?? 0) > (listed[file] ?? 0)));
    } else spare += Math.min(-net, sum(files.filter(file => !existsSync(join(dir, file))).map(file => listed[file] ?? 0)));
  }
  return excess > spare ? up.sort() : [];
}

/** The lines written since the list was last renewed, as far as Git knows. */
function written(dir: string, file: string): ((line: number) => boolean) | undefined {
  const git = (...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8" }).stdout?.trim();
  const since = git("log", "-1", "--format=%H", "--", listFile), lines = since && git("diff", "-U0", since, "--", file);
  if (!lines) return;
  const hunks = [...lines.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)].map(one => ({ from: Number(one[1]), size: Number(one[2] ?? 1) }));
  return line => hunks.some(one => line >= one.from && line < one.from + one.size);
}

export function craft(dir: string) {
  const spots = look(dir), listed = read<Listed>(dir, listFile), reasons = read<Reasons>(dir, reasonFile), errors: string[] = [];
  const list = {} as Record<Rule, Counts>;
  let gone = 0;
  for (const file of Object.keys(reasons)) if (!spots.long.some(one => one.file === file)) errors.push(`${reasonFile}: ${file}: the reason is no longer needed, take it out`);
  for (const rule of names) {
    const left = rule === "long" ? spots.long.filter(one => !Object.hasOwn(reasons, one.file)) : spots[rule];
    const now = list[rule] = count(rule, left), was = listed[rule] ?? {};
    for (const file of risen(dir, now, was)) {
      const here = left.filter(one => one.file === file), isNew = written(dir, file), fresh = isNew ? here.filter(one => isNew(one.line)) : [];
      const told = fresh.length ? fresh : here;
      errors.push(`${rule}: ${file}: ${now[file]}, the list allows ${was[file] ?? 0}: ${rules[rule]}`,
        ...told.slice(0, shown).map(one => `  ${one.file}:${one.line}: ${one.what}`), ...told.length > shown ? [`  and ${told.length - shown} more`] : []);
    }
    gone += Math.max(0, sum(Object.values(was)) - sum(Object.values(now)));
  }
  return { errors, list, spots, gone };
}

export function renew(dir: string, list: Record<Rule, Counts>) {
  writeFileSync(join(dir, listFile), `${JSON.stringify(list, null, 2)}\n`);
}

if (import.meta.main) {
  const dir = resolve(import.meta.dirname, ".."), { values } = parseArgs({ options: { renew: { type: "boolean" }, show: { type: "string" } } });
  const { errors, list, spots, gone } = craft(dir);
  if (values.show) {
    if (!Object.hasOwn(spots, values.show)) throw new Error(`--show takes one of ${Object.keys(spots).join(", ")}`);
    console.log(spots[values.show as keyof Spots].map(one => `${one.file}:${one.line}: ${one.what}`).join("\n"));
  } else if (errors.length && !(values.renew && !existsSync(join(dir, listFile)))) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    if (values.renew) renew(dir, list);
    console.log(names.map(rule => `${rule} ${sum(Object.values(list[rule]))}`).join(", ") + `; ${spots.waiting.length} wait for a caller besides their tests` + (gone ? `; ${gone} fewer than listed` : ""));
  }
}
