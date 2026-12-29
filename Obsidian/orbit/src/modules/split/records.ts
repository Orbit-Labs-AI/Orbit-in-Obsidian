import {
  paneConfigShape, placeEntryShape, deviceRules, deviceState, panes, places, snapshots, vaultRules,
  type FolderEntry, type GlobRule, type PaneConfig, type PlaceEntry,
} from "../../contracts/split.ts";
import type { Rec, Tx } from "../../kernel/index.ts";
import { compileRules, ruleSection } from "./rules.ts";
import { legacyUnion } from "./legacy.ts";
import { isKey, replaceMap, sharedKey, type PlaceWrite } from "./share.ts";
import type { SplitEngine } from "./engine.ts";

type Places = Readonly<Record<string, PlaceEntry>>;
type Move = { from: string; to: string };

export function alternatePanes(row: Rec<typeof panes>) {
  return [...row.alternatives ?? [], ...row.$.open.flatMap(item => {
    if (item.is !== "other-value" || !item.field.startsWith("panes/")) return [];
    const parsed = paneConfigShape.check(item.value);
    return parsed.ok ? [parsed.value] : [];
  })];
}

export function alternatePlaces(row: Rec<typeof places>): PlaceEntry[] {
  return [...row.alternatives ?? [], ...row.$.open.flatMap(item => {
    if (item.is !== "other-value" || item.field !== "kind" && item.field !== "section") return [];
    const parsed = placeEntryShape.check(item.value === null ? {} : { [item.field]: item.value });
    return parsed.ok ? [parsed.value] : [];
  })];
}

export function follow(engine: SplitEngine, tx: Tx, scope: string, moves: readonly Move[], policy = false) {
  const device = engine.context.device, { gate } = engine;
  const byPath = new Map(moves.map(m => [m.from.toLowerCase(), m.to]));
  const rename = (path: string) => {
    for (let n = path.length; n > 0; n = path.lastIndexOf("/", n - 1)) {
      const to = byPath.get(path.slice(0, n).toLowerCase());
      if (to) return to + path.slice(n);
    }
    return path;
  };
  const relocate = (pattern: string) => !pattern.includes("/") ? pattern
    : pattern.startsWith("/") ? "/" + rename(pattern.slice(1)) : rename(pattern);
  const patterns = (rules: readonly GlobRule[]) => rules.map(r => ({ ...r, pattern: relocate(r.pattern) }));
  const arranged = (rows: readonly PaneConfig[]) => rows.map(p => ({
    ...p, folders: p.folders.map(f => ({ ...f, path: rename(f.path) })),
  }));
  const renamePaneFolders = (map: Readonly<Record<string, readonly FolderEntry[]>>) =>
    Object.fromEntries(Object.entries(map).map(([id, list]) => [id, list.map(f => ({ ...f, path: rename(f.path) }))]));
  const hidden = (lines: readonly string[]) => lines.map(line => line.replace(/^(!?\/?)(.+)$/, (_, prefix, path) => prefix + rename(path)));
  const mapped = (entries: Places) => Object.fromEntries(Object.entries(entries).map(([p, value]) => [rename(p), value]));
  const layout = (row: { scope: Readonly<Record<string, string | null>>; reveals: readonly string[] }) => ({
    scope: Object.fromEntries(Object.entries(row.scope).map(([k, p]) => [k, p && rename(p)])),
    reveals: row.reveals.map(k => k.replace(/^([^:]+:(?:pane:)?[^:]+:)(.+)$/, (_, prefix, p) => prefix + rename(p))),
  });

  if (scope === "state") {
    if (policy) {
      engine.ensureDeviceState(tx);
      tx.change(deviceState, device, { teamMigrated: true });
      return;
    }
    const row = tx.get(deviceState, device);
    if (row) tx.change(deviceState, device, layout(row));
    return;
  }

  if (scope === "snapshots") {
    for (const row of [...tx.all(snapshots)]) tx.change(snapshots, row.key, {
      panes: arranged(row.panes),
      ...(row.layout && { layout: { ...row.layout, ...layout(row.layout) } }),
      vaultPlaces: replaceMap(row.vaultPlaces, mapped(row.vaultPlaces)),
      devicePlaces: replaceMap(row.devicePlaces, mapped(row.devicePlaces)),
      vaultPatterns: patterns(row.vaultPatterns), devicePatterns: patterns(row.devicePatterns),
      ...(row.vaultHidden && { vaultHidden: hidden(row.vaultHidden) }),
      ...(row.deviceHidden && { deviceHidden: hidden(row.deviceHidden) }),
    });
    return;
  }

  if (scope === "device") {
    if (engine.localLegacy.length) engine.localLegacy = patterns(engine.localLegacy);
    const row = tx.get(deviceRules, device);
    if (!row || !moves.length) return;
    tx.change(deviceRules, device, {
      places: replaceMap(row.places, mapped(row.places)),
      patterns: patterns(row.patterns),
      hiddenExceptions: hidden(row.hiddenExceptions),
      paneFolders: replaceMap(row.paneFolders, renamePaneFolders(row.paneFolders)),
      history: row.history.map(h => ({
        ...h, beforePlaces: mapped(h.beforePlaces),
        beforePatterns: patterns(h.beforePatterns), beforeHiddenExceptions: hidden(h.beforeHiddenExceptions),
      })),
    });
    return;
  }

  const writes = new Map<string, PlaceWrite>(), retired = new Set<string>();
  for (const row of tx.all(places)) {
    const open = row.$.open.flatMap(o => o.is === "other-value" && o.field === "file" && typeof o.value === "string" ? [o.value] : []);
    const from = row.file ?? (isKey(row.path) ? open[0] : row.path);
    if (!from || !row.section && !row.kind) {
      if (row.file || row.$.open.length || row.prior && !isKey(row.path)) retired.add(row.path);
      continue;
    }
    const to = rename(from);
    if (!policy && to === from && row.path === sharedKey(to) && !open.length) continue;
    if (row.path !== sharedKey(to)) retired.add(row.path);
    const prior = row.prior && tx.wrote(places, row.path, "prior")?.act === row.$.last.act
      ? to === from ? row.prior : { ...row.prior, origin: row.prior.origin ?? row.path } : null;
    const alternatives = alternatePlaces(row);
    writes.set(to, { section: row.section ?? null, kind: row.kind ?? null, prior,
      alternatives: alternatives.length ? alternatives : null, ...(open.length && { resolve: Object.keys(places.fields) }) });
  }
  for (const id of retired) if (!writes.has(id)) writes.set(id, { retire: true });

  const configs = tx.get(panes, "default");
  const shared = tx.get(vaultRules, "default");
  const legacy = shared && legacyUnion(shared);
  const rulesAlts = shared
    ? [...shared.alternatives ?? [], ...shared.$.open.flatMap(r => {
      if (r.is !== "other-value" || r.field !== "patterns") return [];
      const parsed = vaultRules.fields.patterns.check(r.value);
      return parsed.ok ? [parsed.value] : [];
    })].map(group => patterns(group))
    : null;

  gate.share(tx, {
    places: writes, following: true, policy,
    ...(configs && { panes: { next: arranged(configs.panes), alternatives: arranged(alternatePanes(configs)) } }),
    ...(shared && { rules: {
      patterns: patterns(shared.patterns), hiddenExceptions: hidden(shared.hiddenExceptions), alternatives: rulesAlts,
      ...(legacy && { legacy: { source: legacy.source, patterns: legacy.patterns.map(rule => {
        const pattern = relocate(rule.pattern);
        return pattern === rule.pattern ? rule : { ...rule, original: rule.original ?? rule.pattern, pattern };
      }) } }),
    } }),
  });
}

export function promotedPlaces(engine: SplitEngine, local: Places, rules: readonly GlobRule[]) {
  const sections = compileRules(rules);
  const next = { ...local };
  for (const row of engine.context.all(places)) {
    const path = row.file ?? row.path, item = { path, name: path.slice(path.lastIndexOf("/") + 1), folder: !!engine.files?.get(path)?.folder };
    const section = row.section && ruleSection(sections, item);
    if (section) next[path] = { section, ...local[path] };
  }
  return next;
}
