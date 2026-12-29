import { paneConfigShape, placeEntryShape, deviceRules, deviceState, panes, places, snapshots, vaultRules, type GlobRule, type PaneConfig, type PlaceEntry } from "../../contracts/split.ts";
import type { Rec, Tx } from "../../kernel/index.ts";
import { compileRules, ruleSection } from "./rules.ts";
import { legacyUnion } from "./legacy.ts";
import type { SplitEngine } from "./engine.ts";

type Places = Readonly<Record<string, PlaceEntry>>;
type Move = { from: string; to: string };

export function replaceMap<T>(old: Readonly<Record<string, T>>, next: Readonly<Record<string, T>>) {
  const patch: Record<string, T | null> = { ...next };
  for (const path of Object.keys(old)) if (!Object.hasOwn(next, path)) patch[path] = null;
  return patch;
}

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

export function savePanes(tx: Tx, next: readonly PaneConfig[], settle?: string, carried?: readonly PaneConfig[]) {
  const old = tx.get(panes, "default");
  if (!old) return tx.create(panes, { panes: next }, { key: "default" });
  tx.expect(old.$.revision);
  const other = carried ?? old.alternatives?.filter(p => settle !== "all" && p.id !== settle);
  for (const rival of old.$.open) {
    if (rival.is !== "other-value" || !rival.field.startsWith("panes/")) continue;
    const id = rival.field.slice("panes/".length);
    if (carried || settle === "all" || id === settle) {
      tx.resolve(panes, "default", rival.field, next.find(p => p.id === id) ?? null, old.$.revision);
    }
  }
  const remove = old.panes.filter(p => !next.some(n => n.id === p.id));
  tx.change(panes, "default", {
    panes: { remove, add: next, order: next },
    ...(other?.length || old.alternatives) && { alternatives: other?.length ? other : null },
  });
}

export function savePlaces(tx: Tx, next: Places, replace = false) {
  if (replace) {
    for (const row of [...tx.all(places)]) {
      if (!Object.hasOwn(next, row.path)) {
        tx.expect(row.$.revision);
        tx.change(places, row.path, { section: null, kind: null, alternatives: null });
      }
    }
  }
  for (const [path, entry] of Object.entries(next)) {
    const old = tx.get(places, path);
    if (!old) tx.create(places, entry, { key: path });
    else {
      tx.expect(old.$.revision);
      tx.change(places, path, { ...replace && { section: null, kind: null }, ...entry, alternatives: null });
    }
  }
}

export function follow(engine: SplitEngine, tx: Tx, scope: string, moves: readonly Move[]) {
  const device = engine.context.device;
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
  if (scope === "device" && engine.localLegacy.length) engine.localLegacy = patterns(engine.localLegacy);
  const arranged = (rows: readonly PaneConfig[]) => rows.map(p => ({
    ...p, folders: p.folders.map(f => ({ ...f, path: rename(f.path) })),
  }));
  const hidden = (lines: readonly string[]) => lines.map(line => line.replace(/^(!?\/?)(.+)$/, (_, prefix, path) => prefix + rename(path)));
  const mapped = (entries: Places) => Object.fromEntries(Object.entries(entries).map(([p, value]) => [rename(p), value]));

  const layout = (row: { scope: Readonly<Record<string, string | null>>; reveals: readonly string[] }) => ({
    scope: Object.fromEntries(Object.entries(row.scope).map(([k, p]) => [k, p && rename(p)])),
    reveals: row.reveals.map(k => k.replace(/^([^:]+:(?:pane:)?[^:]+:)(.+)$/, (_, prefix, p) => prefix + rename(p))),
  });

  if (scope === "state") {
    const row = tx.get(deviceState, device);
    if (row) tx.change(deviceState, device, layout(row));
  } else if (scope === "snapshots") {
    for (const row of [...tx.all(snapshots)]) tx.change(snapshots, row.key, {
      panes: arranged(row.panes),
      ...(row.layout && { layout: { ...row.layout, ...layout(row.layout) } }),
      vaultPlaces: replaceMap(row.vaultPlaces, mapped(row.vaultPlaces)),
      devicePlaces: replaceMap(row.devicePlaces, mapped(row.devicePlaces)),
      vaultPatterns: patterns(row.vaultPatterns), devicePatterns: patterns(row.devicePatterns),
      ...(row.vaultHidden && { vaultHidden: hidden(row.vaultHidden) }),
      ...(row.deviceHidden && { deviceHidden: hidden(row.deviceHidden) }),
    });
  } else if (scope === "device") {
    const row = tx.get(deviceRules, device);
    if (row) tx.change(deviceRules, device, {
      places: replaceMap(row.places, mapped(row.places)), patterns: patterns(row.patterns), hiddenExceptions: hidden(row.hiddenExceptions),
      history: row.history.map(h => ({ ...h, beforePlaces: mapped(h.beforePlaces),
        beforePatterns: patterns(h.beforePatterns), beforeHiddenExceptions: hidden(h.beforeHiddenExceptions) })),
    });
  } else {
    const configs = tx.get(panes, "default");
    const rules = tx.get(vaultRules, "default");
    const changed = new Map<string, PlaceEntry & { prior?: Rec<typeof places>["prior"]; alternatives?: readonly PlaceEntry[] }>();
    for (const row of tx.all(places)) {
      if (!row.section && !row.kind) continue;
      const to = rename(row.path);
      if (to === row.path) continue;
      const prior = row.prior && tx.wrote(places, row.path, "prior")?.act === row.$.last.act
        ? { ...row.prior, origin: row.prior.origin ?? row.path } : null;
      const other = alternatePlaces(row);
      changed.set(to, { ...(row.section && { section: row.section }), ...(row.kind && { kind: row.kind }), prior,
        ...(other.length && { alternatives: other }) });
      if (!changed.has(row.path)) changed.set(row.path, {});
    }
    for (const [path, entry] of changed) {
      const old = tx.get(places, path);
      if (old) {
        tx.expect(old.$.revision);
        tx.change(places, path, { section: null, kind: null, alternatives: null, ...entry });
      } else tx.create(places, entry, { key: path });
    }
    if (configs) savePanes(tx, arranged(configs.panes), undefined, arranged(alternatePanes(configs)));
    if (!rules) return;
    const legacy = legacyUnion(rules);
    const alternatives = [...rules.alternatives ?? [], ...rules.$.open.flatMap(r => {
      if (r.is !== "other-value" || r.field !== "patterns") return [];
      const parsed = vaultRules.fields.patterns.check(r.value);
      return parsed.ok ? [parsed.value] : [];
    })].map(patterns);
    tx.expect(rules.$.revision);
    tx.change(vaultRules, "default", {
      ...alternatives.length && { alternatives },
      patterns: patterns(rules.patterns), hiddenExceptions: { remove: rules.hiddenExceptions, add: hidden(rules.hiddenExceptions) },
      ...(legacy && { legacy: { ...legacy, patterns: legacy.patterns.map(rule => {
        const pattern = relocate(rule.pattern);
        return pattern === rule.pattern ? rule : { ...rule, original: rule.original ?? rule.pattern, pattern };
      }) } }),
    });
  }
}

export function promotedPlaces(engine: SplitEngine, local: Places, rules: readonly GlobRule[]) {
  const sections = compileRules(rules);
  const next = { ...local };
  for (const row of engine.context.all(places)) {
    const path = row.path, item = { path, name: path.slice(path.lastIndexOf("/") + 1), folder: !!engine.files?.get(path)?.folder };
    const section = row.section && ruleSection(sections, item);
    if (section) next[path] = { section, ...local[path] };
  }
  return next;
}
