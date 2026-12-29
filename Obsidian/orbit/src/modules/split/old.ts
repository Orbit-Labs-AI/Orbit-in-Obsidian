import {
  deviceRules, deviceState, keepPrevious, snapshots, type FolderEntry, type PlaceEntry, type PreviousSplit, type SplitHostAdapter,
} from "../../contracts/split.ts";
import { moves, takeOver, type MoveStep } from "../../contracts/split-moves.ts";
import { digest, Refusal, type Of, type Speaker, type Tx, type Values } from "../../kernel/index.ts";
import { toSection } from "./classifier.ts";
import type { SplitEngine } from "./engine.ts";
import { takeoverLegacyRules } from "./legacy.ts";

type Result = Of<typeof takeOver.output>;
type Part = Of<typeof keepPrevious.input>["part"];
type Row = Record<string, unknown>;
const row = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const path = (p: unknown): p is string => typeof p === "string" && p.length <= 1000 && !/[\\:\u0000-\u001f]/.test(p)
  && p.split("/").every(part => part && part !== "." && part !== "..");
const names = ["upper", "middle", "agent"] as const;

function folders(settings: unknown, available: readonly string[]) {
  const result: Record<string, FolderEntry[]> = {};
  if (!row(settings) || typeof settings.switcher !== "string") return result;
  const remaining = new Map(available.map(p => [p.toLowerCase(), p]));
  let pane = "upper";
  for (const line of settings.switcher.split(/\r?\n/)) {
    const s = line.trim();
    if (!s) { if (result.upper?.length) pane = "middle"; continue; }
    if (s.startsWith("#")) continue;
    const at = s.lastIndexOf("="), key = (at < 0 ? s : s.slice(0, at)).trim().replace(/^\/+|\/+$/g, "").toLowerCase();
    const file = remaining.get(key);
    if (!file || !path(file)) continue;
    const icon = at < 0 ? "" : s.slice(at + 1).trim().replace(/^lucide-/i, "").toLowerCase();
    (result[pane] ??= []).push({ path: file, icon: /^[a-z0-9-]{1,60}$/.test(icon) ? icon : "folder" });
    remaining.delete(key);
  }
  return result;
}

function layout(sections: unknown, scope: unknown, available: readonly string[]) {
  const weights: Record<string, number> = {}, collapsed: Record<string, boolean> = {}, roots: Record<string, string> = {};
  for (const name of names) {
    if (row(scope) && typeof scope[name] === "string" && available.includes(scope[name])) roots[name] = scope[name];
    if (!row(sections)) continue;
    const size = row(sections.sizes) && sections.sizes[name];
    if (typeof size === "number" && size > 0 && size <= 100) weights[name] = size;
    collapsed[name] = Array.isArray(sections.folded) && sections.folded.includes(name);
  }
  return { weights: Object.keys(weights).length >= 2 ? weights : {}, collapsed, scope: roots };
}

function interrupted(data: PreviousSplit, read: (s: string) => unknown) {
  if (!data.pending || !data.device) return;
  const lines = data.pending.replace(/^\uFEFF/, "").split(/\r?\n/);
  const head = read(lines.shift()!);
  if (!row(head) || head.v !== 1 || head.device !== data.device || typeof head.id !== "string" || !row(head.entry)
    || !Array.isArray(head.ops) || head.ops.length > 10_000 || !Array.isArray(head.proof)) return;
  const completed = new Set<number>();
  for (const line of lines) {
    if (!line) continue;
    const part = read(line);
    if (!row(part)) break;
    if (part.done === true && typeof part.step === "number") completed.add(part.step);
  }
  const steps: MoveStep[] = [], rest: MoveStep[] = [];
  for (const [i, item] of head.ops.entries()) {
    if (!row(item)) return;
    const proof = digest(JSON.stringify(head.proof[i] ?? null));
    const into = completed.has(i) ? steps : rest;
    if (item.kind === "path" && path(item.from) && path(item.to) && typeof item.folder === "boolean") {
      into.push({ does: "move", from: item.from, to: item.to, folder: item.folder, proof });
    } else if (item.kind === "mkdir" && path(item.path)) into.push({ does: "make", to: item.path, folder: true, proof });
    else if (item.kind === "rmdir" && path(item.path)) into.push({ does: "clear", from: item.path, folder: true, proof });
    else return;
  }
  if (!steps.length && !rest.length) return;
  return {
    id: `split-move:${digest(head.id)}` as const,
    value: { what: head.entry.type === "undo" ? "undone" : "moved", state: "stopped",
      into: path(head.entry.target) ? head.entry.target : "", steps, rest, lost: [], links: [] } satisfies Values<typeof moves>,
  };
}

async function plan(source: PreviousSplit, top: string[]) {
  const left: Result["left"][number][] = [];
  const skipped = (what: string, en: string, zh: string) => { if (left.length < 499) left.push({ what, why: { en, zh } }); };
  const parse = (text: string, what: string): unknown => {
    try { return JSON.parse(text.replace(/^\uFEFF/, "")); }
    catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      skipped(what, "Incomplete or unreadable entry", "记录不完整或无法读取");
      return null;
    }
  };
  const decode = (input: unknown, what: string) => typeof input === "string" ? parse(input, what) : input;
  const pins = folders(decode(source.settings, "switcher"), top);
  const sections = source.sections.map(v => decode(v, "sections")).find(v => row(v) && v.v === 1);
  const state = layout(sections, decode(source.scope, "scope"), top);
  const move = interrupted(source, s => parse(s, "pending move"));
  if (source.pending && !move) skipped("pending move", "No valid plan for this device", "没有属于这台设备的有效移动计划");
  const entries = new Map<string, Row & { at: number }>();
  const remember = (input: unknown) => {
    if (!row(input) || input.v !== 1 || typeof input.id !== "string" || !input.id || typeof input.time !== "string"
      || typeof input.device !== "string" || !/^[a-f0-9]{6,16}$/.test(input.device) || typeof input.type !== "string") return;
    const at = Date.parse(input.time);
    if (!Number.isFinite(at) || at < 0 || at > 9_999_999_999_999) return;
    entries.set(input.id, { ...input, at });
  };
  for await (const file of source.history) {
    for (const line of file.text.split(/\r?\n/)) if (line.trim()) remember(parse(line, "history"));
  }
  const own = decode(source.own, "local history");
  if (Array.isArray(own)) for (const entry of own) remember(entry);
  const history: NonNullable<Values<typeof deviceState>["oldHistory"]>[number][] = [];
  const saved: Array<{ key: `split-snapshot:${string}`; value: Omit<Values<typeof snapshots>, "panes"> }> = [];
  for (const [id, entry] of [...entries].sort((a, b) => a[1].at - b[1].at)) {
    const data = entry.state;
    if (entry.type !== "snapshot") {
      const label = String(entry.type).slice(0, 50);
      history.push({ id: "old:" + digest(id), at: entry.at, summary: { en: "Previous Split View: " + label, zh: "旧版分栏：" + label } });
      continue;
    }
    if (!row(data) || typeof entry.name !== "string" || !entry.name.trim() || !Array.isArray(data.device) ||
        !data.device.every(v => typeof v === "string") || !(data.vault === null || typeof data.vault === "string") || !row(data.properties)) {
      if (!entry.auto) skipped("snapshot", "Invalid snapshot", "快照格式有误");
      continue;
    }
    const vaultPlaces: Record<string, PlaceEntry> = Object.create(null);
    for (const [name, prop] of Object.entries(data.properties)) {
      const section = row(prop) && toSection(prop.value);
      if (section && path(name)) vaultPlaces[name] = { section };
    }
    const vault = takeoverLegacyRules(data.vault ?? ""), device = takeoverLegacyRules(data.device.join("\n"));
    if (vault.skippedRegex.length || device.skippedRegex.length) skipped("snapshot", "Regular expressions cannot be restored as globs", "正则表达式不能恢复为通配符");
    if (vault.patterns.length > 500 || device.patterns.length > 500 || Object.keys(vaultPlaces).length > 10_000) {
      skipped("snapshot", "Snapshot exceeds the current limits", "快照超过当前的容量限制");
      continue;
    }
    saved.push({ key: `split-snapshot:${digest(id)}`, value: {
      name: entry.name.slice(0, 120), savedAt: entry.at, vaultPlaces, vaultPatterns: vault.patterns,
      devicePatterns: device.patterns, devicePlaces: {},
    } });
  }
  const retained = history.slice(-100);
  const taken = retained.length + Number(!!move) + Number(Object.keys(pins).length > 0)
    + Number(Object.values(state).some(map => Object.keys(map).length > 0));
  return { state, pins, history: retained, saved, move, result: { taken, left } };
}

export function previousSplit(engine: SplitEngine, host?: SplitHostAdapter) {
  const { device } = engine.context;
  let draft: Awaited<ReturnType<typeof plan>> | undefined, running: Promise<Result> | undefined;
  let expected: Part | undefined;
  const run = async (caller: Speaker): Promise<Result> => {
    const done = engine.context.get(deviceState, device)?.takenOver;
    if (done) return done;
    if (!host?.readPrevious || !engine.files) throw new Refusal("missing", { zh: "无法读取旧版分栏记录。", en: "Previous Split View records are unavailable." });
    const data = draft = await plan(await host.readPrevious(engine.files), engine.topFolders());
    const keep = (part: Part) => {
      expected = part;
      return caller.call(keepPrevious, { part });
    };
    if (Object.keys(data.pins).length) await keep("folders");
    if (data.saved.length) {
      const { imported, omitted } = (await keep("snapshots")).out;
      data.result.taken += imported;
      if (omitted) data.result.left.push({
        what: "snapshots",
        why: {
          zh: `本机没有更多空间，${omitted} 份较早的快照仍保留在旧版历史中。`,
          en: `${omitted} older snapshots remain in the previous history because this device's snapshot list is full.`,
        },
      });
    }
    if (data.move) await keep("moves");
    await keep("state");
    return data.result;
  };
  return {
    takeOver: {
      async run(_: Of<typeof takeOver.input>, caller: Speaker) {
        return running ??= run(caller).finally(() => { expected = draft = running = undefined; });
      },
    },
    keepPrevious(tx: Tx, { part }: Of<typeof keepPrevious.input>) {
      if (!draft || part !== expected || tx.get(deviceState, device)?.takenOver) throw new Refusal("stale", { zh: "没有待接管的记录。", en: "No pending takeover." });
      const { state, pins, saved, history, move } = draft;
      if (part === "folders") {
        const current = engine.ensureDeviceRules(tx);
        tx.change(deviceRules, device, { paneFolders: { ...pins, ...current.paneFolders } });
      } else if (part === "snapshots") {
        const panes = engine.readConfiguredPanes(tx);
        const existing = new Set([...tx.all(snapshots)].map(s => s.key));
        const room = Math.max(0, snapshots.most! - existing.size);
        const candidates = saved.filter(s => !existing.has(s.key));
        const omitted = Math.max(0, candidates.length - room);
        for (const { key, value } of candidates.slice(omitted)) tx.create(snapshots, { ...value, panes }, { key });
        return { imported: saved.length - omitted, omitted };
      } else if (part === "moves") {
        if (move && !tx.get(moves, move.id)) tx.create(moves, move.value, { key: move.id });
      } else {
        const current = engine.ensureDeviceState(tx);
        tx.change(deviceState, device, {
          scope: { ...state.scope, ...current.scope }, weights: { ...state.weights, ...current.weights },
          collapsed: { ...state.collapsed, ...current.collapsed }, oldHistory: history, takenOver: draft.result,
        });
      }
      return { imported: 0, omitted: 0 };
    },
  };
}
