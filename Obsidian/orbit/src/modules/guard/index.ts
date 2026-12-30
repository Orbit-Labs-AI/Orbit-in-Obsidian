import {
  ambiguousPart, copyBrowser, decideDeletions, deletionDecided, deletionLimit, filesHeld, guardModule, guardReasons, keptVersions, oldFolder, pathPrivacy, policyChanged, privateFolder,
  rollback, setupFolder, type Guard, type GuardReason, type HeldFile, type Moving,
} from "../../contracts/guard.ts";
import { goingRule, localRights, type Going } from "../../contracts/access.ts";
import { approvedBuilds, checkFounder, foundTeamStops, installPreflightHost, protectedRules, teamFoundHost } from "../../contracts/guard-team.ts";
import { invite } from "../../contracts/identity-team.ts";
import { clipboard } from "../../contracts/services.ts";
import { excludedFolders } from "../../contracts/document.ts";
import { archiveFolder, attachmentListPathAllowed, attachmentLists } from "../../contracts/lifecycle.ts";
import { transport } from "../../contracts/sync.ts";
import { deviceSettings, digest, implement, personSettings, Refusal, settings, type Context, type Of } from "../../kernel/index.ts";
import { checkMaintainerRecord, checkTeamRule } from "./authority.ts";
import { createMaintainersPart } from "./maintainers.ts";
import { createSignerPart } from "./signers.ts";
import { teamUi } from "./team-ui.ts";
import { privateSorting } from "./private-sort.ts";
import { logPath, preserved } from "./preserved.ts";
import { teamProtection } from "./team-wire.ts";
import { GUARD_PROTECTED_KEY, guardOldKindGifts, guardOldTakeHandlers } from "./old.ts";

type Direction = "going" | "coming";
type Decision = Of<typeof decideDeletions.input>["action"];
type Loss = {
  path: string;
  device: string | null;
  version: string | undefined;
  record: boolean;
  kind: "gone" | "created" | "changed";
};
type Hold = (path: string, why: GuardReason, device?: string | null) => void;
interface Losses {
  missing: Map<string, Loss>;
  earlier: Loss[];
  pendingMoves: string[];
}
interface Review {
  batch: string; direction: Direction; since: string; why: "many" | "unexpected";
  files: Map<string, Loss>; order: readonly Loss[]; earlier: number;
  decided: Decision | null; applied?: boolean;
}

const legacy = /^(?:Agent\/)?Collaboration\//i;

function policy(context: Context, founding = false) {
  const team = context.workspace.kind === "team", folders = new Set<string>(), excluded = new Set<string>(), archives = new Set<string>();
  const base = context.get(settings, "guard");
  const choice = base?.values[privateFolder.id];
  const prot = team && choice == null ? context.get(protectedRules, GUARD_PROTECTED_KEY) : undefined;
  const normalize = (path: string) => path.replaceAll("\\", "/").normalize("NFC").toLowerCase();
  const cleanArchive = (path: string) => path.trim().replaceAll("\\", "/").replace(/\/+$/, "");
  const limits = context.explain(deletionLimit), skips = context.explain(excludedFolders), archive = context.explain(archiveFolder);
  if (!skips.locked && context.get(settings, "document")?.values[excludedFolders.id] == null)
    for (const folder of excludedFolders.normal) excluded.add(normalize(folder));
  let known = !team || choice != null || (prot?.privateFolder != null && prot.unproven === false);
  let limit = limits.value;
  if (skips.locked) for (const folder of skips.value) excluded.add(normalize(folder));
  if (archive.locked && archive.value) { const folder = cleanArchive(archive.value); if (folder) archives.add(normalize(folder)); }
  function add(key: string, value: unknown) {
    if (value == null || key === deletionLimit.id && limits.locked || key === excludedFolders.id && skips.locked || key === archiveFolder.id && archive.locked) return;
    if (key === excludedFolders.id && Array.isArray(value)) {
      for (const folder of value) if (typeof folder === "string") excluded.add(normalize(folder));
    } else if (key === archiveFolder.id && typeof value === "string") { const folder = cleanArchive(value); if (folder) archives.add(normalize(folder)); }
    else if (key === privateFolder.id) {
      const name = oldFolder(value);
      if (name === undefined) known = false;
      else if (name) folders.add(name.normalize("NFC").toLowerCase());
    } else if (key === deletionLimit.id) limit = Math.min(limit, typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);
  }
  if (prot) {
    add(privateFolder.id, prot.privateFolder);
    for (const rival of prot.$.open) {
      if (rival.is !== "other-value" || rival.field === "unproven") known = false;
      else if (rival.field === "privateFolder") {
        known = false;
        add(privateFolder.id, rival.value);
      }
    }
  }
  for (const module of ["guard", "document", "lifecycle"]) {
    const me = personSettings(module, !team, context.me);
    const solo = team && context.keptSoloSettings && context.get(settings, module + "@me");
    const shared = module === "guard" ? base : context.get(settings, module);
    for (const row of [shared, solo, me && context.get(settings, me), context.get(deviceSettings, module)]) {
      if (!row) continue;
      for (const [key, value] of Object.entries(row.values)) add(key, value);
      for (const rival of row.$.open) {
        if (rival.is === "other-value") {
          const key = rival.field.slice("values/".length);
          if (team && row === base && key === privateFolder.id && !founding) known = false;
          add(key, rival.value);
        } else if (module === "guard") known = false;
      }
    }
  }
  const lists = team ? context.setting(attachmentLists).filter(attachmentListPathAllowed).map(normalize) : [];
  return { team, folder: known ? "" : null, additional: [...folders].sort(), limit, excluded: [...excluded].sort(), archives: [...archives].sort(), lists };
}

function checkPrivacy(file: Moving, direction: Direction, privacy: Guard["privacy"]): GuardReason | undefined {
  const { path, ignored, tracked } = file;
  const scope = privacy(path, ignored);
  if (scope === "private") {
    if (tracked) return "shared-before";
    return ignored && privacy(path, false) !== "private" ? "excluded" : "private";
  }
  if (scope === "unknown" && (direction === "going" || ignored === null || path.split(/[\\/]/).some(ambiguousPart))) return "unknown";
}

class Moves {
  readonly #arrivals = new Map<string, { free: number; held: number; prior: number }>();
  readonly #earlier: Loss[] = [];
  readonly #gone: Moving[] = [];

  consider(file: Moving, direction: Direction, reason: GuardReason | undefined) {
    const { path, version, created } = file;
    if (file.gone) {
      if (!reason) this.#gone.push(file);
      return;
    }
    if (direction === "going" && reason && reason !== "unknown") return;
    if (direction === "going" && file.earlier && !reason) {
      this.#earlier.push({ path, version, device: file.device ?? null, record: false, kind: created ? "created" : "changed" });
    }
    if (!created || !version) return;
    const group = this.#arrivals.get(version) ?? { free: 0, held: 0, prior: 0 };
    if (reason) group.held++;
    else if (file.earlier) group.prior++;
    else group.free++;
    this.#arrivals.set(version, group);
  }

  matchMoves(covered: ReadonlySet<string> | undefined, reverse: Review | undefined, limit: number, hold: Hold): Losses {
    const earlier = this.#earlier.length > limit ? this.#earlier : [];
    const pendingMoves: string[] = [], missing = new Map<string, Loss>();
    for (const file of this.#gone) {
      const { path, version } = file;
      const name = path.replaceAll("\\", "/"), piece = logPath(name);
      const record = piece || legacy.test(name) && !/\.tmp$/i.test(name);
      if (record && version && (piece ? covered?.has(name) : file.byOrbit)) continue;
      const prior = reverse?.applied && reverse.decided === "restore" && reverse.files.get(path);
      if (prior && prior.kind === "created" && version && version === prior.version) continue;

      const group = version && this.#arrivals.get(version);
      if (group && !record && group.free > 0) {
        group.free--;
      } else if (group && !record && group.prior > 0) {
        group.prior--;
        if (earlier.length) pendingMoves.push(path);
      } else if (group && group.held > 0) {
        group.held--;
        hold(path, "unknown");
      } else {
        missing.set(path, { path, version, device: file.device ?? null, record, kind: "gone" });
      }
    }
    return { missing, earlier, pendingMoves };
  }
}

function sameBatch(old: Review, files: ReadonlyMap<string, Loss>): boolean {
  return old.files.size === files.size && old.order.every(({ path, version, device, kind }) => {
    const current = files.get(path);
    return version && current?.version === version && current.device === device && current.kind === kind;
  });
}

export default implement(guardModule, (context, caller) => {
  const signing = createSignerPart(context, () => maintainersPart.maintainers);
  const maintainersPart = createMaintainersPart(context, caller);
  const sorting = privateSorting(context, maintainersPart.maintainers, signing.remember);
  const reviews = new Map<Direction, Review>(), recent = { going: new Map<string, number>(), coming: new Map<string, number>() };
  const lists = new Map<Direction, { index: Map<string, HeldFile>; rows: HeldFile[]; counts: Map<GuardReason, number> }>();
  let founding = !!maintainersPart.snapshot().founders?.length;
  let teamStamp = context.newest(settings), localStamp = context.newest(deviceSettings), protStamp = context.newest(protectedRules), rules = policy(context, founding);
  let announced = rules, next = 0, generation = 0, lookup: Parameters<Guard["ignoresChanged"]>[0];
  const current = (notified = false) => {
    const team = context.newest(settings), local = context.newest(deviceSettings), prot = context.newest(protectedRules);
    const resolving = !!maintainersPart.snapshot().founders?.length;
    if (notified || team !== teamStamp || local !== localStamp || prot !== protStamp || founding !== resolving) {
      founding = resolving;
      rules = policy(context, founding);
      teamStamp = team;
      localStamp = local;
      protStamp = prot;
    }
    return rules;
  };
  const team = teamProtection(context, maintainersPart, signing.remember, sorting.status, () => current().additional);
  const live = new Map<string, boolean>();
  const changed = () => {
    generation++;
    live.clear();
    reviews.clear();
    context.emit(policyChanged, null);
  };
  let going: Going | undefined, expectsAccess = false, stopAccess = () => {};
  context.modules(parts => { expectsAccess = parts.some(part => part.of.id === "access"); })();
  context.defer(context.items(goingRule, items => {
    const access = items.find(item => item.module === "access")?.code;
    if (going === access) return;
    stopAccess();
    going = access;
    stopAccess = going?.watch(changed) ?? (() => {});
    changed();
  }));
  context.defer(() => stopAccess());
  const refresh = () => {
    const updated = current(true);
    if (JSON.stringify(updated) === JSON.stringify(announced)) return;
    announced = updated;
    changed();
  };
  for (const table of [settings, deviceSettings]) context.defer(context.live(table, { where: row => /^(guard|document|lifecycle)(@|$)/.test(row.id) }, refresh));
  for (const table of [protectedRules, approvedBuilds]) {
    let seen = context.newest(table);
    context.defer(context.live(table, {}, () => {
      const latest = context.newest(table);
      if (seen === latest) return;
      seen = latest;
      announced = current();
      changed();
    }));
  }
  context.defer(maintainersPart.maintainers.watch(changed));
  changed();
  let liveRoad: object | undefined, asking = 0;
  const privacy: Guard["privacy"] = (path, ignored) => {
    const answer = ignored !== undefined ? ignored : lookup ? lookup(path) ?? live.get(path) ?? null : false;
    return context.signal.aborted ? "unknown" : pathPrivacy(path, { ...current(), ignored: answer });
  };
  async function privacyLive(path: string, signal?: AbortSignal): Promise<ReturnType<typeof pathPrivacy>> {
    const scope = privacy(path);
    if (scope !== "unknown" || context.signal.aborted || signal?.aborted || privacy(path, false) !== "shared") return scope;
    if (!context.has(transport)) return "unknown";
    const road = context.use(transport);
    if (road !== liveRoad) { liveRoad = road; live.clear(); }
    if (!road.ignored) return "unknown";
    const cut = new AbortController();
    const stop = AbortSignal.any([cut.signal, context.signal, ...(signal ? [signal] : [])]);
    const { promise, resolve } = Promise.withResolvers<boolean | null>();
    let done = false;
    const finish = (value: boolean | null): void => { if (done) return; done = true; resolve(value); };
    const key = `ignored:${++asking}`;
    context.work.after(2_000, key, () => { cut.abort(); finish(null); }, context.own);
    const before = generation;
    try {
      void road.ignored(path, stop).then(value => finish(typeof value === "boolean" ? value : null), () => finish(null));
      const answer = await promise;
      if (answer === null) return "unknown";
      if (generation === before) {
        if (live.size >= 4_096) live.clear();
        live.set(path, answer);
      }
      return privacy(path);
    } finally {
      context.work.forget(key);
    }
  }

  function reviewLosses(direction: Direction, since: string, { missing, earlier, pendingMoves }: Losses, hold: Hold) {
    const now = context.now(), recentFiles = recent[direction], old = reviews.get(direction);
    for (const [key, time] of recentFiles) if (now - time >= 600_000) recentFiles.delete(key);
    let unexpected = false, overlapping = false;
    const fresh: string[] = [];
    for (const { path, version, device, record } of missing.values()) {
      unexpected ||= record;
      overlapping ||= old?.why === "many" && old.files.get(path)?.kind === "gone";
      const key = JSON.stringify([path, version, device]);
      if (!recentFiles.has(key)) fresh.push(key);
    }
    if (!unexpected && !overlapping && recentFiles.size + fresh.length <= rules.limit) {
      for (const key of fresh) recentFiles.set(key, now);
      missing.clear();
    }
    for (const loss of earlier) missing.set(loss.path, loss);

    const same = old && sameBatch(old, missing);
    if (!same || old.decided !== "confirm") for (const path of pendingMoves) hold(path, "unknown");
    if (!missing.size) {
      reviews.delete(direction);
      return;
    }
    if (same && old.decided) {
      reviews.set(direction, { ...old, applied: true });
      if (old.decided === "restore") for (const { path, device } of missing.values()) hold(path, "restore", device);
      return;
    }
    const why = unexpected ? "unexpected" : "many";
    if (!same) {
      const batch = digest([context.device, direction, since, ++next].join(":"));
      reviews.set(direction, {
        batch, direction, since, why, files: missing, order: [...missing.values()],
        earlier: earlier.length, decided: null,
      });
    }
    for (const { path, device } of missing.values()) hold(path, why, device);
  }

  const check = (direction: Direction): Guard["going"] => async (files, signal, logs, scope) => {
    signal.throwIfAborted();
    context.signal.throwIfAborted();
    const active = current(), before = generation, last = lists.get(direction), old = reviews.get(direction);
    const since = new Date(context.now()).toISOString();
    const held = new Map<string, GuardReason>(), counts = new Map<GuardReason, number>();
    const index = new Map<string, HeldFile>(), rows: HeldFile[] = [], added: HeldFile[] = [];
    const founder = active.team && active.folder === null ? maintainersPart.founderDevice() : undefined;
    const setupNotice = founder ? checkFounder(founder) : setupFolder.says;
    const hold = (path: string, why: GuardReason, device: string | null = null) => {
      const prior = last?.index.get(path), setup = why === "unknown" && active.team && active.folder === null;
      const item: HeldFile = {
        path, direction, why, device, since: prior?.why === why ? prior.since : since,
        role: setup && !founder || active.team && why === "shared-before" ? "maintainer" : "person",
        says: setup ? setupNotice : guardReasons[why],
      };
      index.set(path, item);
      rows.push(item);
      held.set(path, item.why);
      counts.set(why, (counts.get(why) ?? 0) + 1);
      if (prior?.why !== why && why !== "private" && why !== "excluded" && why !== "restore" && why !== "rights-pending") added.push(item);
    };
    const covered = logs && await preserved(context, logs, signal);
    const reverse = direction === "coming" ? reviews.get("going") : undefined;
    const moves = new Moves(), pending: Moving[] = [];
    const batch = active.team ? team.batch(direction === "coming", signal) : null;
    for (const [i, file] of files.entries()) {
      if (i && i % 512 === 0) {
        await context.work.breathe();
        signal.throwIfAborted();
        context.signal.throwIfAborted();
      }
      let reason = checkPrivacy(file, direction, privacy);
      if (batch && (!reason || reason === "unknown" && file.ignored === false)) {
        const check = batch.check(file);
        if (check instanceof Promise) {
          await check;
          pending.push(file);
          continue;
        }
        reason = check ?? reason;
      }
      if (reason) hold(file.path, reason);
    }
    if (pending.length && batch) {
      signal.throwIfAborted();
      const heldBack = await batch.finish();
      for (const file of pending) {
        const reason = heldBack.get(file.path) ?? checkPrivacy(file, direction, privacy);
        if (reason) hold(file.path, reason);
      }
    }
    signal.throwIfAborted();
    context.signal.throwIfAborted();
    if (direction === "going" && expectsAccess) {
      const shared = files.filter(file => !held.has(file.path));
      for (const { path } of going ? await going.send(shared, signal) : shared) hold(path, "rights");
    }
    if (direction === "coming" && expectsAccess && rules.team) {
      const shared = files.filter(file => !held.has(file.path));
      const { against, pending, unread } = await going?.receive?.(shared, signal)
        ?? { against: [], pending: shared.flatMap(({ path, incoming }) => incoming === undefined ? [] : [path]), unread: [] };
      for (const path of pending) hold(path, "rights-pending");
      for (const path of unread) hold(path, "rights-unread");
      for (const { path } of against) hold(path, "incoming-rights");
    }
    for (const file of files) moves.consider(file, direction, held.get(file.path));
    if (last !== lists.get(direction) || old !== reviews.get(direction) || before !== generation)
      throw new Refusal("changed", { en: "The sync rules changed. Check again.", zh: "同步规则已修改，请重新检查。" });

    if (scope === "history") return held;
    const losses = moves.matchMoves(covered, reverse, active.limit, hold);
    reviewLosses(direction, since, losses, hold);
    lists.set(direction, { index, rows, counts });
    if (added.length) context.emit(filesHeld, added);
    return held;
  };

  return {
    gives: {
      ...teamUi(context),
      "guard.kept-files": (_, show) => show([{
        kind: "row", id: "guard.browse-copies", name: copyBrowser.name,
        what: { zh: "查看过去 30 天内替换或移除文件前保留的副本。这些副本只保存在本机。", en: "Review copies saved before files were replaced or removed in the last 30 days. They stay on this device." },
        control: { words: { zh: "浏览", en: "Browse" }, act: { opens: copyBrowser, name: copyBrowser.name } },
      }]),
      "guard.copy-browser": async (screen, stay) => { (await import("./copies.ts")).browseCopies(screen, stay); },
      "guard.roster": maintainersPart.maintainers,
      "guard.maintainers": (change, by) => checkMaintainerRecord(change, by, maintainersPart.snapshot()),
      "guard.places": team.place,
      "guard.protected": checkTeamRule,
      "guard.signers": checkTeamRule,
      "guard.approved-builds": checkTeamRule,
      ...guardOldKindGifts,
      "guard.check": {
      get audit() { return going?.audit; },
      get privacyReady() { return !context.signal.aborted && current().folder !== null; },
      get generation() { return generation; }, get limit() { return rules.limit; }, privacy, privacyLive,
      mayCreate(path, by) {
        if (privacy(path) === "unknown") return undefined;
        const actor = { ...by, ...localRights(context, by), device: context.device, now: context.now(), restores: false };
        return team.place({ does: "create", path }, actor) ?? { yes: true };
      },
      excluded(path) {
        const clean = path.replaceAll("\\", "/").normalize("NFC").toLowerCase(), scope = privacy(clean, false);
        if (context.signal.aborted || scope === "private") return true;
        if (clean.split("/").some(part => ambiguousPart(part) || /^(?:archive|archived|archives|归档)$/.test(part))) return true;
        if (rules.archives.some(folder => clean === folder || clean.startsWith(folder + "/"))) return true;
        if (rules.excluded.some(folder => clean === folder || clean.startsWith(folder + "/"))) return !(scope === "shared" && rules.lists.includes(clean));
        return false;
      },
      async beforeWrite(path, previous, reason) { await context.use(keptVersions).keep(path, previous, reason); },
      ignoresChanged(read) { lookup = read; changed(); },
      delivered(direction) {
        const review = reviews.get(direction), list = lists.get(direction);
        if (!review?.applied) return;
        reviews.delete(direction);
        if (list && review.decided === "restore") {
          for (const path of review.files.keys()) {
            const held = list.index.get(path);
            if (!held) continue;
            list.index.delete(path);
            list.counts.set(held.why, list.counts.get(held.why)! - 1);
          }
          list.rows = [...list.index.values()];
        }
      },
      attestOutgoing(batch, signal) { return going?.attest ? going.attest(batch, signal) : Promise.resolve(null); },
      incomingInfo(path) { return going?.incomingInfo?.(path) ?? null; },
      going: check("going"), coming: check("coming"),
    } },
    operations: {
      beginTeam: maintainersPart.begin,
      handOverMaintainers: maintainersPart.handOver,
      keepErases: maintainersPart.keepErases,
      ...signing.operations,
      sortPrivateNow: sorting,
      foundTeamStatus: ({ folder = "" }, eye) => context.use(teamFoundHost).look(folder, eye.signal),
      foundTeam: { run: async (wish, turn) => {
        if (turn.via !== "window" || turn.by.agent || turn.by.person !== context.me) {
          throw new Refusal("person-only", {
            zh: "只有本人在窗口中亲自确认，才能建立团队空间。",
            en: "Only the person pressing in the window can set up a team workspace.",
          });
        }
        const why = await context.use(teamFoundHost, turn).found(wish, turn.signal);
        if (why) throw new Refusal(why, foundTeamStops[why]);
        return {};
      } },
      copyInvite: { run: async (_input, turn) => {
        const { out } = await turn.call(invite, {}, { signal: turn.signal });
        if (!turn.by.agent) await context.use(clipboard, turn).write({ text: out.address });
        return { address: out.address };
      } },
      ...team.operations,
      ...guardOldTakeHandlers,
      importMaintainersTeam(tx, item) {
        const { genesis } = maintainersPart.snapshot(), { values } = item.record;
        if (genesis && values && typeof values === "object" && !Array.isArray(values) && !("genesis" in values && values.genesis != null)) {
          return guardOldTakeHandlers.importMaintainersTeam(tx, { ...item, record: { ...item.record, values: { ...values, genesis } } });
        }
        return guardOldTakeHandlers.importMaintainersTeam(tx, item);
      },
      runInstallPreflight: ({ mode = "install", teamVaultOverride = false }) =>
        context.use(installPreflightHost).check({ mode, teamVaultOverride }),
      listKept: ({ offset = 0 }) => context.use(keptVersions).list(offset),
      showKept: ({ id, offset = 0 }) => context.use(keptVersions).show(id, offset),
      restoreKept: { run: ({ id }, turn) => context.use(keptVersions, turn).restore(id, turn.signal) },
      guardStatus({ offset = 0 }, eye) {
        const counts = new Map<GuardReason, number>();
        for (const list of lists.values()) for (const [why, count] of list.counts) {
          if (count) counts.set(why, (counts.get(why) ?? 0) + count);
        }
        const active = current(), needsSetup = active.team && active.folder === null;
        const founderDevice = needsSetup ? maintainersPart.founderDevice() : undefined;
        return {
          ...!eye.by.agent && founderDevice && { founderDevice },
          counts: [...counts].map(([why, count]) => ({ why, count })),
          limit: active.limit, setup: needsSetup && !founderDevice ? setupFolder : null,
          held: eye.by.agent ? [] : [...lists.values()].flatMap(list => list.rows.slice(offset, offset + 100)),
          git: { zh: "Git 同步和备份收发前都会检查私密文件和删除。", en: "Git sync and backup check private files and deletions in both directions." },
          obsidianSync: { zh: "Orbit 无法拦截 Obsidian Sync 的传输或删除。请在 Obsidian Sync 中排除私有文件夹。", en: "Orbit cannot stop Obsidian Sync from sending files or deletions. Exclude private folders in Obsidian Sync." },
          none: { zh: "未启用同步时，不会传输文件。", en: "Without sync, no files are transferred." },
          waiting: eye.by.agent ? [] : [...reviews.values()].map(({ batch, direction, since, order, why, decided, earlier }) => ({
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
