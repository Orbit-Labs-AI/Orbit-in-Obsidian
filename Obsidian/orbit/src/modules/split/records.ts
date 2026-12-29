import { deviceRules, deviceState, panes, places, snapshots, vaultRules, type GlobRule, type PaneConfig, type PlaceEntry } from "../../contracts/split.ts";
import type { Tx } from "../../kernel/index.ts";
import { compileRules, ruleMatch, ruleSection } from "./rules.ts";
import type { SplitEngine } from "./engine.ts";

type Places = Readonly<Record<string, PlaceEntry>>;
type Move = { from: string; to: string };

export function replaceMap<T>(old: Readonly<Record<string, T>>, next: Readonly<Record<string, T>>) {
  const patch: Record<string, T | null> = { ...next };
  for (const path of Object.keys(old)) if (!Object.hasOwn(next, path)) patch[path] = null;
  return patch;
}

export function savePanes(tx: Tx, next: readonly PaneConfig[]) {
  const old = tx.get(panes, "default");
  if (!old) return tx.create(panes, { panes: next }, { key: "default" });
  const remove = old.panes.filter(p => !next.some(n => n.id === p.id));
  tx.change(panes, "default", { panes: { remove, add: next, order: next } });
}

export function savePlaces(tx: Tx, next: Places, replace = false) {
  if (replace) {
    for (const row of [...tx.all(places)]) {
      if (!Object.hasOwn(next, row.path)) tx.change(places, row.path, { section: null, kind: null });
    }
  }
  for (const [path, entry] of Object.entries(next)) {
    if (!tx.get(places, path)) tx.create(places, entry, { key: path });
    else tx.change(places, path, replace ? { section: null, kind: null, ...entry } : entry);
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
    const changed = new Map<string, PlaceEntry>();
    for (const row of tx.all(places)) {
      if (!row.section && !row.kind) continue;
      const to = rename(row.path);
      if (to === row.path) continue;
      changed.set(to, { ...(row.section && { section: row.section }), ...(row.kind && { kind: row.kind }) });
      if (!changed.has(row.path)) changed.set(row.path, {});
    }
    for (const [path, entry] of changed) {
      if (tx.get(places, path)) tx.change(places, path, { section: null, kind: null, ...entry });
      else tx.create(places, entry, { key: path });
    }
    if (configs) savePanes(tx, arranged(configs.panes));
    if (rules) tx.change(vaultRules, "default", {
      patterns: patterns(rules.patterns), hiddenExceptions: { remove: rules.hiddenExceptions, add: hidden(rules.hiddenExceptions) },
      ...(rules.legacy && { legacy: { ...rules.legacy, patterns: rules.legacy.patterns.map(rule => {
        const pattern = relocate(rule.pattern);
        return pattern === rule.pattern ? rule : { ...rule, original: rule.original ?? rule.pattern, pattern };
      }) } }),
    });
  }
}

export function promotedPlaces(engine: SplitEngine, local: Places, rules: readonly GlobRule[]) {
  const sections = compileRules(rules), kinds = compileRules(rules, true);
  const next = { ...local };
  for (const row of engine.context.all(places)) {
    const path = row.path, item = { path, name: path.slice(path.lastIndexOf("/") + 1), folder: !!engine.files?.get(path)?.folder };
    const section = row.section && ruleSection(sections, item);
    const kind = row.kind ? ruleMatch(kinds, item)?.kind : undefined;
    if (section || kind !== undefined) next[path] = {
      ...(section && { section }), ...(kind !== undefined && { kind: kind ?? "ordinary" }), ...local[path],
    };
  }
  return next;
}
