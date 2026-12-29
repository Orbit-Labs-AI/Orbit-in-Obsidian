import { deviceDrafts, localStatus } from "./device.ts";
import { canRegisterPath, ensureFile, fileRegister } from "../../contracts/document.ts";
import { oldKinds, type ImportCount, type ImportReport, type OldKind, type OldRemark, type RecordHost } from "../../contracts/old-records.ts";
import { GITHUB_LOGIN, personOfLogin } from "../../contracts/identity.ts";
import { syncModule, syncSettle, withSyncHold } from "../../contracts/sync.ts";
import {
  listRemarks, movedAt, oldDevice, oldVersion, remarkOf, remarks, runs, saveRemarks, saveRun, start, transferChanged,
  transferRefusals, transferStatus, updateRemark, type OldStore, type Remark, type Run,
} from "../../contracts/transfer.ts";
import { files, Refusal, type Context, type Eye, type Item, type Key, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { hiddenEvent, shorten } from "../../shared/old.ts";
import { trackMoves } from "./records/moves.ts";
import { watchItems, watchPoint } from "../../shared/points.ts";
import { recordMigrator } from "./records/index.ts";
import { parseAttachmentListReport, REGISTRIES_FILE } from "./legacy-settings.ts";
import { readSharedFile } from "../../shared/privacy.ts";
import { oldPlaces } from "./places.ts";

type Issue = Omit<Remark, "$" | "remark" | "at" | "settled">;
type Turn = Speaker & Eye;
type Progress = NonNullable<Of<typeof transferStatus.output>["now"]>;
const refused = (why: keyof typeof transferRefusals) => new Refusal(why, transferRefusals[why]);
const unpack = <T extends { readonly $: unknown }>(row: T) =>
  Object.fromEntries(Object.entries(row).filter(([key, value]) => key !== "$" && value !== null));

const lineNumber = (index: number | undefined) => index === undefined ? null : index + 1;
const openCounts = (rows: readonly ImportCount[] | undefined) => (rows ?? []).some(row => row.unread > 0 || row.waiting > 0);

function issue(store: OldStore, one: OldRemark, mine: boolean): Issue {
  const full = one.words ?? "";
  return {
    store: store === "personal" || one.path?.startsWith("Orbit/") ? "personal" : "team",
    kind: shorten(one.field ?? one.id?.split(":")[0] ?? "record", 80),
    is: shorten(one.is, 40), says: one.says, words: shorten(full, 20_000), cut: full.length > 20_000,
    path: one.path ?? null, line: lineNumber(one.line), endLine: lineNumber(one.endLine), record: one.id ?? null,
    private: mine || one.is === "unknown" || one.is === "damaged",
  };
}

export function migration(context: Context) {
  const gifts = watchItems<Item<{ feature: OldKind["feature"] }, OldKind>>(context.signal, show => context.items(oldKinds, show));
  const register = watchPoint(context, fileRegister);
  const batches = new Map<string, Issue[]>();
  let active: AbortController | undefined, current: Progress | null = null;
  const notify = () => context.emit(transferChanged, null);
  const legacy = () => context.use(oldVersion);
  const permitted = (store: OldStore) => context.workspace.kind === "team" ? context.role() === "maintainer" : store === "personal";

  async function keep(store: OldStore, run: Key<"run">, reports: readonly ImportReport[]) {
    let number = 0;
    for (const report of reports) {
      const issues = [...report.remarks.map(one => issue(store, one, false)),
        ...report.private?.remarks.map(one => issue(store, one, true)) ?? []];
      for (let offset = 0; offset < issues.length; offset += 50) {
        const batch = run + ":" + number++;
        batches.set(batch, issues.slice(offset, offset + 50));
        try { await context.own.call(saveRemarks, { batch }); }
        finally { batches.delete(batch); }
      }
    }
  }

  async function attachmentListRemarks(): Promise<OldRemark[]> {
    if (context.workspace.kind !== "team" || !context.has(files)) return [];
    const sourceFiles = context.use(files), info = sourceFiles.get(REGISTRIES_FILE);
    if (!info || info.folder) return [];
    let raw: string | null = null;
    try { raw = await readSharedFile(sourceFiles, REGISTRIES_FILE, () => false); } catch { raw = null; }
    return parseAttachmentListReport(raw).problems.map(problem => ({
      is: problem.id === "unreadable" || problem.id === "version" || problem.id === "registries" ? "unreadable" : "invalid-entry",
      field: "attachment-lists", id: problem.id.slice(0, 120), path: REGISTRIES_FILE, says: problem.why, words: problem.why.en.slice(0, 500),
    }));
  }

  const gitSyncSays = {
    zh: "接管后请在 Orbit 设置的“同步”（Sync）页为本台电脑打开“Git 同步”（Git sync，sync.git）；旧版的 Git 同步开关没有带过来。",
    en: "Turn on Git sync (Git sync, sync.git) for this computer in Orbit Settings → Sync after the takeover; the old Git sync switch was not carried over.",
  };
  function gitSyncReportNote(): OldRemark {
    return { is: "note", field: "git-sync", says: gitSyncSays, words: gitSyncSays.en };
  }

  async function begin({ trial = false }: Of<typeof start.input>, turn: Turn) {
    if (active) throw refused("running");
    const stop = active = new AbortController(), signal = AbortSignal.any([stop.signal, turn.signal]);
    try {
      const source = await legacy().records(signal);
      if (!source) throw refused("nothing-old");
      const { store } = source;
      if (!permitted(store)) throw refused("maintainer-first");
      if (context.isOn(syncModule)) {
        const { out } = await turn.call(syncSettle, {}, { signal });
        if (!out.settled) throw new Refusal("sync-pending", out.says ?? transferRefusals["sync-pending"]);
      } else if (context.workspace.kind === "team") throw refused("sync-pending");
      await Promise.all([register.ready, gifts.ready]);
      const readers = await Promise.all(gifts.now.map(item => item.load()));
      const counts = new Map<string, ImportCount>(), reports: ImportReport[] = [];
      const progress = (row: ImportCount) => {
        counts.set(row.kind, { ...row });
        current = { kind: row.kind, counts: [...counts.values()] };
      };
      const host: RecordHost = {
        ...source.host, ...trackMoves(source.host), workspace: context.workspace.kind, maintainer: context.role() === "maintainer",
        device: source.host.device ?? (context.has(oldDevice) ? context.use(oldDevice) : null),
        movedAt: movedAt([...context.all(runs)]) ?? (trial ? null : new Date(context.now()).toISOString()),
        now: () => context.now(),
        pause: () => context.work.breathe(turn), settled: async () => permitted(store),
        person(login, edition) {
          if (login === "me" && edition === "personal") return context.me;
          const name = login.trim().replace(/^@/, "").toLowerCase();
          return GITHUB_LOGIN.test(name) ? personOfLogin(name) : null;
        },
        file: path => register.now?.keyOf(path, turn) ?? null,
        async ensure(path) {
          if (!canRegisterPath(path) || !register.now || register.now.keyOf(path, turn)) return;
          if (!permitted(store)) throw refused("maintainer-first");
          await turn.call(ensureFile, { path }, { signal });
        },
        private(path) {
          if (hiddenEvent.test(path) || /^(?:Collaboration|Agent\/collaboration|Tools\/obsidian)\//.test(path)) return false;
          if (path.startsWith("Orbit/")) return context.workspace.kind === "team";
          return register.now?.privacy(path, turn) !== "shared";
        },
        progress, report: report => reports.push(report),
      };
      const run = trial ? null : (await context.own.call(saveRun, { store, counts: [], complete: false })).out.run;
      const migrate = async () => {
        const caller = { ...turn, signal, importProgress: () => {
          if (!permitted(store)) throw refused("maintainer-first");
          if (current) turn.importProgress?.({ now: current.kind, counts: current.counts });
          else turn.importProgress?.(undefined);
        } };
        let completed = false, whole = false, clean = false;
        try {
          const result = await recordMigrator(host, caller, readers)({ edition: store, missingFields: [], dryRun: trial });
          clean = result.pendingFields.length === 0 && result.warnings.length === 0 && !reports.some(one =>
            openCounts(one.counts) || openCounts(one.private?.counts) || (one.private?.later.size ?? 0) > 0
            || one.private?.remarks.some(row => row.is !== "decided"));
          completed = !trial && !signal.aborted && result.status === "done" && clean;
          whole = !signal.aborted && result.status !== "skipped" && (trial ? clean : completed);
        } finally {
          if (run && !turn.signal.aborted) {
            const extra = context.workspace.kind === "team" ? [...await attachmentListRemarks(), gitSyncReportNote()] : await attachmentListRemarks();
            if (extra.length) reports.push({ counts: [], remarks: extra, later: new Map<string, unknown>() });
            await keep(store, run, reports);
            await context.own.call(saveRun, { store, run, counts: reports.flatMap(one => one.counts), complete: completed });
          }
        }
        const issues = reports.reduce((n, one) => n + one.remarks.length + (one.private?.remarks.length ?? 0), 0);
        return { run, counts: reports.flatMap(one => one.counts), whole, looks: Math.min(issues, 5_000) };
      };
      return await (trial ? migrate() : withSyncHold(context, turn, start.id, start.name, migrate));
    } finally {
      active = undefined;
      current = null;
      if (!context.signal.aborted) notify();
    }
  }

  function list(input: Of<typeof listRemarks.input>, eye: Eye): Of<typeof listRemarks.output> {
    let hidden = 0;
    const visible = [...eye.all(remarks)].filter(row => {
      if (!input.settled && row.settled) return false;
      if (eye.by.agent && row.private) { hidden++; return false; }
      return true;
    }).sort((a, b) => a.remark < b.remark ? -1 : a.remark === b.remark ? 0 : 1);
    const after = input.after, rest = after ? visible.filter(one => one.remark > after) : visible;
    const page = rest.slice(0, input.most ?? 50);
    return {
      private: Math.min(hidden, 5_000), next: rest.length > page.length ? page.at(-1)!.remark : null,
      remarks: page.map(row => unpack(row) as Of<typeof listRemarks.output>["remarks"][number]),
    };
  }
  async function status(_: unknown, eye: Eye): Promise<Of<typeof transferStatus.output>> {
    const local = [...eye.all(runs)];
    const [first, ...later] = local;
    const row = (one: Run) => ({ ...unpack(one), by: one.$.made.by?.person ?? null }) as NonNullable<Of<typeof transferStatus.output>["first"]>;
    const store = (await legacy().records(eye.signal))?.store ?? null;
    const last = local.at(-1);
    return {
      store, waits: store && !permitted(store) ? transferRefusals["maintainer-first"] : null,
      is: active ? "running" : last ? last.ended ? "done" : "stopped" : store ? "waits" : "nothing",
      now: current, first: first ? row(first) : null, later: later.slice(-50).reverse().map(row),
      looks: Math.min([...eye.all(remarks)].filter(one => !one.settled).length, 5_000),
      things: localStatus(eye), stays: oldPlaces.flatMap(place => place.stays ? [{ what: place.name, why: place.stays }] : []),
    };
  }
  return {
    ...deviceDrafts(context),
    start: { run: begin },
    stop: { async run() { active?.abort(new Refusal("stopped", { en: "Import stopped.", zh: "已停止接管。" })); return {}; } },
    status, listRemarks: list,
    saveRun(tx: Tx, { run, counts, complete, store }: Of<typeof saveRun.input>) {
      if (!run) return { run: tx.create(runs, { store, began: tx.now, counts, from: [], late: false }) };
      const prior = tx.need(runs, run);
      if (prior.ended || prior.store !== store) throw refused("running");
      tx.change(runs, run, { counts, ...(complete && { ended: tx.now }) });
      return { run };
    },
    saveRemarks(tx: Tx, { batch }: Of<typeof saveRemarks.input>) {
      const pending = batches.get(batch);
      if (!pending) throw refused("nothing-old");
      for (const one of pending) {
        const key = remarkOf(one);
        if (!tx.get(remarks, key)) tx.create(remarks, { ...one, at: tx.now }, { key });
      }
    },
    updateRemark(tx: Tx, { remark }: Of<typeof updateRemark.input>) {
      const row = tx.need(remarks, remark);
      if (row.private && tx.by.agent) throw new Refusal("forbidden", remarks.name!);
      if (!row.settled) tx.change(remarks, remark, { settled: "left" });
    },
  };
}
