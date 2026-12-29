import {
  paneConfigShape, placeEntryShape, deviceRules, deviceState, panes, places, snapshots, vaultRules,
  type FolderEntry, type GlobRule, type PaneConfig, type PlaceEntry,
} from "../../contracts/split.ts";
import type { Rec, Tx } from "../../kernel/index.ts";
import { compileRules, ruleSection } from "./rules.ts";
import { legacyUnion } from "./legacy.ts";
import { isKey, type PlaceWrite, type SharePlan } from "./share.ts";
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

  const placeWrites = new Map<string, PlaceWrite>();
  const retiredIds = new Set<string>();
  for (const row of tx.all(places)) {
    const openFiles = row.$.open
      .filter(o => o.is === "other-value" && o.field === "file" && typeof o.value === "string")
      .map(o => o.value as string);
    const hasOpenPrivateFile = gate.team && openFiles.some(f => !gate.isShared(f));
    const hasContent = row.file != null || row.section != null || row.kind != null;
    if (!hasContent && !row.prior && !row.alternatives && !row.$.open.length) continue;

    const hasPrivateOrigin = gate.team && Boolean(row.prior?.origin && (!isKey(row.prior.origin) || (() => {
      const originFile = tx.get(places, row.prior!.origin!)?.file;
      return originFile !== undefined && !gate.isShared(originFile);
    })()));
    const from = row.file ?? (gate.team && isKey(row.path) ? openFiles[0] : row.path);
    if (!from) {
      if (policy || hasOpenPrivateFile || hasPrivateOrigin || (gate.team && !isKey(row.path))) retiredIds.add(row.path);
      continue;
    }
    const to = rename(from);
    const needsMigration = gate.team && (!isKey(row.path) || !gate.isShared(from) || !gate.isShared(to) || hasOpenPrivateFile || hasPrivateOrigin);
    if (to === from && !needsMigration) continue;

    if (!row.section && !row.kind) {
      retiredIds.add(row.path);
      continue;
    }

    const prior = row.prior && tx.wrote(places, row.path, "prior")?.act === row.$.last.act
      ? { ...row.prior, origin: row.prior.origin ?? row.path } : null;
    const other = policy ? [] : alternatePlaces(row);
    if (to !== from || row.path !== gate.key(to)) retiredIds.add(row.path);
    placeWrites.set(to, {
      section: row.section ?? null,
      kind: row.kind ?? null,
      prior,
      alternatives: other.length ? other : null,
      resolve: hasOpenPrivateFile ? ["file", "section", "kind", "prior", "alternatives"] : [],
    });
  }
  for (const rowId of retiredIds) {
    if (!placeWrites.has(rowId)) placeWrites.set(rowId, { retire: true });
  }

  const configs = tx.get(panes, "default");
  const shared = tx.get(vaultRules, "default");
  const legacy = shared && legacyUnion(shared);
  const rulesAlts = shared && !policy
    ? [...shared.alternatives ?? [], ...shared.$.open.flatMap(r => {
      if (r.is !== "other-value" || r.field !== "patterns") return [];
      const parsed = vaultRules.fields.patterns.check(r.value);
      return parsed.ok ? [parsed.value] : [];
    })].map(group => patterns(group))
    : null;

  const plan: SharePlan = {
    ...(placeWrites.size ? { places: placeWrites } : {}),
    ...(configs ? {
      panes: {
        next: arranged(configs.panes),
        ...(policy ? { dropAlternatives: true } : { alternatives: arranged(alternatePanes(configs)) }),
      },
    } : {}),
    ...(shared ? {
      rules: {
        patterns: patterns(shared.patterns),
        hiddenExceptions: hidden(shared.hiddenExceptions),
        ...(legacy ? {
          legacy: {
            source: legacy.source,
            patterns: legacy.patterns.map(rule => {
              const pattern = relocate(rule.pattern);
              return pattern === rule.pattern ? rule : { ...rule, original: rule.original ?? rule.pattern, pattern };
            }),
          },
        } : {}),
        alternatives: rulesAlts,
        resolveRivals: true,
      },
    } : {}),
    keepExistingPlaces: true,
    prependPatterns: true,
  };
  gate.share(tx, plan);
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
