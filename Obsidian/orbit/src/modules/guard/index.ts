import {
  ambiguousPart, decideDeletions, deletionDecided, deletionLimit, filesHeld, guardModule, guardReasons, keptVersions, oldFolder, pathPrivacy, policyChanged, privateFolder,
  rollback, setupFolder, type Guard, type GuardReason, type HeldFile, type LogPieces, type Moving,
} from "../../contracts/guard.ts";
import { excludedFolders } from "../../contracts/document.ts";
import { deviceSettings, digest, implement, personSettings, Refusal, settings, type Context, type Of } from "../../kernel/index.ts";

type Direction = "going" | "coming";
type Decision = Of<typeof decideDeletions.input>["action"];
type Loss = { path: string; device: string | null; version: string | undefined; record: boolean; kind: "gone" | "created" | "changed" };
interface Review {
  batch: string; direction: Direction; since: string; why: "many" | "unexpected";
  files: Map<string, Loss>; order: readonly Loss[]; earlier: number;
  decided: Decision | null; applied?: boolean;
}

const log = /^Orbit\/log\//i;
const legacy = /^(?:Agent\/)?Collaboration\//i;

async function preserved(context: Context, { removed, kept }: LogPieces, signal: AbortSignal) {
  const covered = new Set<string>(), acts = new Set<string>();
  for (const files of [kept, removed]) for (const [path, raw] of files) {
    signal.throwIfAborted();
    if (!path.startsWith("Orbit/log/") || files === kept && removed.has(path)) continue;
    const content = await context.inspectLog(path.slice(6), raw);
    if (content.warning || !content.acts.length) continue;
    const device = path.split("/")[2]!;
    const keys = content.acts.map(act => device + ":" + JSON.stringify(act));
    if (files === kept) for (const key of keys) acts.add(key);
    else if (keys.every(key => acts.has(key))) covered.add(path);
  }
  return covered;
}

function policy(context: Context) {
  const team = context.workspace.kind === "team", folders = new Set<string>(), excluded = new Set<string>();
  const base = context.get(settings, "guard");
  const normalize = (path: string) => path.replaceAll("\\", "/").normalize("NFC").toLowerCase();
  if (context.get(settings, "document")?.values[excludedFolders.id] == null)
    for (const folder of excludedFolders.normal) excluded.add(normalize(folder));
  let known = !team || base?.values[privateFolder.id] != null, limit: number = deletionLimit.normal;
  function add(key: string, value: unknown) {
    if (value == null) return;
    if (key === excludedFolders.id && Array.isArray(value)) {
      for (const folder of value) if (typeof folder === "string") excluded.add(normalize(folder));
    } else if (key === "lifecycle.archive-folder" && typeof value === "string" && value) excluded.add(normalize(value));
    else if (key === privateFolder.id) {
      const name = oldFolder(value);
      if (name === undefined) known = false;
      else if (name) folders.add(name.normalize("NFC").toLowerCase());
    } else if (key === deletionLimit.id) limit = Math.min(limit, typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);
  }
  for (const module of ["guard", "document", "lifecycle"]) {
    const me = personSettings(module, !team, context.me);
    const solo = team && context.keptSoloSettings && context.get(settings, module + "@me");
    for (const row of [context.get(settings, module), solo, me && context.get(settings, me), context.get(deviceSettings, module)]) {
      if (!row) continue;
      for (const [key, value] of Object.entries(row.values)) add(key, value);
      for (const rival of row.$.open) {
        if (rival.is === "other-value") add(rival.field.slice("values/".length), rival.value);
        else if (module === "guard") known = false;
      }
    }
  }
  return { team, folder: known ? "" : null, additional: [...folders].sort(), limit, excluded: [...excluded].sort() };
}

export default implement(guardModule, context => {
  const reviews = new Map<Direction, Review>(), recent = { going: new Map<string, number>(), coming: new Map<string, number>() };
  const lists = new Map<Direction, { index: Map<string, HeldFile>; rows: HeldFile[] }>();
  let teamStamp = context.newest(settings), localStamp = context.newest(deviceSettings), rules = policy(context);
  let announced = rules, next = 0, generation = 0, lookup: Parameters<Guard["ignoresChanged"]>[0];
  const current = () => {
    const team = context.newest(settings), local = context.newest(deviceSettings);
    if (team !== teamStamp || local !== localStamp) {
      rules = policy(context);
      teamStamp = team;
      localStamp = local;
    }
    return rules;
  };
  const changed = () => {
    generation++;
    reviews.clear();
    context.emit(policyChanged, null);
  };
  const refresh = () => {
    const updated = current();
    if (JSON.stringify(updated) === JSON.stringify(announced)) return;
    announced = updated;
    changed();
  };
  for (const table of [settings, deviceSettings]) context.live(table, { where: row => /^(guard|document|lifecycle)(@|$)/.test(row.id) }, refresh);
  changed();
  const privacy: Guard["privacy"] = (path, ignored = lookup ? lookup(path) : false) => context.signal.aborted ? "unknown" : pathPrivacy(path, { ...current(), ignored });

  const check = (direction: Direction): Guard["going"] => async (files: readonly Moving[], signal, logs) => {
    signal.throwIfAborted();
    context.signal.throwIfAborted();
    const held = new Map<string, GuardReason>(), missing = new Map<string, Loss>();
    const outgoing = direction === "going", old = reviews.get(direction);
    const before = generation, last = lists.get(direction), since = new Date(context.now()).toISOString();
    const index = new Map<string, HeldFile>(), rows: HeldFile[] = [], added: HeldFile[] = [];
    const hold = (path: string, why: GuardReason, device: string | null = null) => {
      const prior = last?.index.get(path), setup = why === "unknown" && rules.team && rules.folder === null;
      const item: HeldFile = {
        path, direction, why, device, since: prior?.why === why ? prior.since : since,
        role: setup || rules.team && why === "shared-before" ? "maintainer" : "person",
        says: setup ? setupFolder.says : guardReasons[why],
      };
      index.set(path, item);
      rows.push(item);
      held.set(path, item.why);
      if (prior?.why !== why && why !== "private" && why !== "excluded" && why !== "restore") added.push(item);
    };
    const covered = logs && await preserved(context, logs, signal);
    const arrivals = new Map<string, { free: number; held: number; prior: number }>(), earlier: Loss[] = [], goneFiles: Loss[] = [];
    const reverse = !outgoing && reviews.get("going");
    for (const [i, file] of files.entries()) {
      if (i && i % 512 === 0) {
        await context.work.breathe();
        signal.throwIfAborted();
        context.signal.throwIfAborted();
      }
      const { path, ignored, tracked, gone, version } = file;
      const scope = privacy(path, ignored);
      if (scope === "private") hold(path, tracked ? "shared-before" : ignored && privacy(path, false) !== "private" ? "excluded" : "private");
      else if (scope === "unknown" && (outgoing || ignored === null || path.split(/[\\/]/).some(ambiguousPart))) hold(path, "unknown");
      if (gone && !held.has(path)) {
        const name = path.replaceAll("\\", "/"), piece = log.test(name), record = piece || legacy.test(name) && !/\.tmp$/i.test(name);
        if (record && version && (piece ? covered?.has(name) : file.byOrbit)) continue;
        const prior = reverse && reverse.applied && reverse.decided === "restore" && reverse.files.get(path);
        if (prior && prior.kind === "created" && version && version === prior.version) continue;
        goneFiles.push({ path, version, device: file.device ?? null, record, kind: "gone" });
      } else if (!gone && outgoing && file.earlier && !held.has(path)) {
        earlier.push({ path, version, device: file.device ?? null, record: false, kind: file.created ? "created" : "changed" });
      }
      if (!gone && file.created && version) {
        const reason = held.get(path);
        if (outgoing && reason && reason !== "unknown") continue;
        const group = arrivals.get(version) ?? { free: 0, held: 0, prior: 0 };
        if (held.has(path)) group.held++; else if (file.earlier) group.prior++; else group.free++;
        arrivals.set(version, group);
      }
    }
    signal.throwIfAborted();
    context.signal.throwIfAborted();
    if (last !== lists.get(direction) || old !== reviews.get(direction) || before !== generation)
      throw new Refusal("changed", { en: "The sync rules changed. Check again.", zh: "同步规则已变化，请重新检查。" });
    const pendingMoves: string[] = [];
    let unexpected = false, overlapping = false;
    for (const loss of goneFiles) {
      const { path, version, record } = loss, group = version && arrivals.get(version);
      if (group && !record && group.free > 0) { group.free--; continue; }
      if (group && group.prior > 0 && !record) {
        group.prior--;
        if (earlier.length > rules.limit) pendingMoves.push(path);
        continue;
      }
      if (group && group.held > 0) { group.held--; hold(path, "unknown"); continue; }
      missing.set(path, loss);
      unexpected ||= record;
      overlapping ||= old?.why === "many" && old.files.get(path)?.kind === "gone";
    }
    const now = context.now(), recentFiles = recent[direction];
    for (const [key, time] of recentFiles) if (now - time >= 600_000) recentFiles.delete(key);
    const fresh = [...missing.values()].map(({ path, version, device }) => JSON.stringify([path, version, device])).filter(key => !recentFiles.has(key));
    if (!unexpected && !overlapping && recentFiles.size + fresh.length <= rules.limit) {
      for (const key of fresh) recentFiles.set(key, now);
      missing.clear();
    }
    if (earlier.length > rules.limit) for (const loss of earlier) missing.set(loss.path, loss);
    const same = old?.files.size === missing.size && old.order.every(({ path, version, device, kind }) => {
      const next = missing.get(path);
      return version && next?.version === version && next.device === device && next.kind === kind;
    });
    if (!same || old?.decided !== "confirm") for (const path of pendingMoves) hold(path, "unknown");
    if (same && old?.decided) {
      reviews.set(direction, { ...old, applied: true });
      if (old.decided === "restore") for (const { path, device } of missing.values()) hold(path, "restore", device);
    } else if (missing.size) {
      const why = unexpected ? "unexpected" : "many";
      if (!same) {
        const batch = digest([context.device, direction, since, ++next].join(":"));
        reviews.set(direction, { batch, direction, since, why, files: missing, order: [...missing.values()], earlier: earlier.length > rules.limit ? earlier.length : 0, decided: null });
      }
      for (const { path, device } of missing.values()) hold(path, why, device);
    } else reviews.delete(direction);
    lists.set(direction, { index, rows });
    if (added.length) context.emit(filesHeld, added);
    return held;
  };

  return {
    gives: { "guard.check": {
      get generation() { return generation; }, get limit() { return rules.limit; }, privacy,
      excluded(path) {
        const clean = path.replaceAll("\\", "/").normalize("NFC").toLowerCase();
        return context.signal.aborted || privacy(clean, false) === "private" ||
          clean.split("/").some(part => ambiguousPart(part) || /^(?:archive|archived|archives|归档)$/.test(part)) ||
          rules.excluded.some(folder => clean.startsWith(folder + "/"));
      },
      async beforeWrite(path, previous, reason) { await context.use(keptVersions).keep(path, previous, reason); },
      ignoresChanged(read) { lookup = read; changed(); },
      delivered(direction) {
        const review = reviews.get(direction), list = lists.get(direction);
        if (!review?.applied) return;
        reviews.delete(direction);
        if (list && review.decided === "restore") {
          for (const path of review.files.keys()) list.index.delete(path);
          list.rows = [...list.index.values()];
        }
      },
      going: check("going"), coming: check("coming"),
    } },
    operations: {
      listKept: ({ offset = 0 }) => context.use(keptVersions).list(offset),
      showKept: ({ id, offset = 0 }) => context.use(keptVersions).show(id, offset),
      restoreKept: { run: ({ id }, turn) => context.use(keptVersions, turn).restore(id, turn.signal) },
      guardStatus({ offset = 0 }) {
        return {
          limit: rules.limit, setup: rules.team && rules.folder === null ? setupFolder : null,
          held: [...lists.values()].flatMap(list => list.rows.slice(offset, offset + 100)),
          git: { zh: "Git 同步和备份收发前都会检查私有文件和删除。", en: "Git sync and backup check private files and deletions in both directions." },
          obsidianSync: { zh: "Orbit 无法拦截 Obsidian Sync 的传输或删除。请在 Obsidian Sync 中排除私有文件夹。", en: "Orbit cannot stop Obsidian Sync from sending files or deletions. Exclude private folders in Obsidian Sync." },
          none: { zh: "未启用同步时，不会传输文件。", en: "Without sync, no files are transferred." },
          waiting: [...reviews.values()].map(({ batch, direction, since, order, why, decided, earlier }) => ({
            batch, direction, since, count: order.length, earlier, says: earlier ? rollback : guardReasons[why], decided,
            files: order.slice(offset, offset + 100).map(({ path, device, record, kind }) => ({ path, device, record, ...(kind !== "gone" && { earlier: true }) })),
          })),
        };
      },
      decideDeletions: { async run({ batch, action }, turn) {
        const review = [...reviews.values()].find(one => one.batch === batch);
        if (!review || review.decided || review.order.some(file => !file.version)) throw new Refusal("stale", decideDeletions.refuses!["stale"]!);
        review.decided = action;
        try { context.emit(deletionDecided, null, turn); }
        catch (error) { review.decided = null; throw error; }
        return { requested: review.files.size };
      } },
    },
  };
});
