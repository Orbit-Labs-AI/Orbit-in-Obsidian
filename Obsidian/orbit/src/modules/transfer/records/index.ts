import type { ImportCount, OldKind, OldRemark, OldSource, Reading, RecordHost } from "../../../contracts/old-records.ts";
import { Refusal, type AnyCollection, type Caller, type Eye, type OldRecord } from "../../../kernel/index.ts";
import { canonical, plain } from "../../../shared/old.ts";
import { sources } from "./source.ts";

interface Request { edition: "team" | "personal" | "mixed" | "none"; missingFields: readonly string[]; dryRun: boolean }
const removed = { en: "This was deleted here. Check the later old version before restoring anything.", zh: "这里已删除这条记录，请先核对旧版中的后续修改，再决定是否恢复。" };
const collision = { en: "This key belongs to private work on this device. Give the private page a copy of its own or make it shared, then import again.", zh: "这个编号已用于这台设备的私密内容。请为私密页面另存一份副本或将其改为共享，然后再重新导入。" };
const missing = { en: "This record was not found in the old store. It has not been deleted here.", zh: "旧存储中未找到这条记录，这里仍然保留。" };
const earlier = { en: "Another device brought a different version. Check this earlier content before using it.", zh: "另一台设备已导入不同的版本。请先核对这份较早的内容，再决定是否采用。" };
const rights = { en: "Check the proposed change of rights. The old record cannot grant access.", zh: "请核对旧记录提出的权限修改。旧记录不能授予权限。" };
const waiting = { en: "The version before this deletion has not arrived.", zh: "删除前的版本尚未到达。" };
const ledger = () => ({
  counts: [] as ImportCount[], remarks: [] as OldRemark[], later: new Map<string, unknown>(),
  keys: new Set<string>(), added: new Set<string>(), pending: new Set<string>(), warnings: new Set<string>(),
});
const count = (kind: string): ImportCount => ({ kind, seen: 0, here: 0, added: 0, deleted: 0, waiting: 0, unread: 0 });

export function recordMigrator(host: RecordHost, caller: Caller & Pick<Eye, "all" | "importProgress">, kinds: readonly OldKind[]) {
  return async ({ edition, missingFields, dryRun }: Request) => {
    const shared = ledger(), personal = ledger(), { counts, remarks, later, keys, added, pending, warnings } = shared;
    for (const field of missingFields) pending.add(field);
    const other = count("unclaimed"), privateOther = count("unclaimed");
    counts.push(other);
    personal.counts.push(privateOther);
    const done = (status: "done" | "partial" | "skipped") =>
      ({ status, keys: [...keys], added: [...added], pendingFields: [...pending], warnings: [...warnings] });
    let reported = false;
    const report = () => {
      if (reported) return;
      reported = true;
      const held = personal.counts.some(row => row.seen) || personal.remarks.length;
      host.report({ counts, remarks, later, ...(held && { private: {
        counts: personal.counts, remarks: personal.remarks, later: personal.later, keys: [...personal.keys], added: [...personal.added],
      } }) });
    };
    const note = (remark: OldRemark, wait = false) => {
      const mine = remark.path && (host.private(remark.path) || /\.md$/i.test(remark.path) && host.private(host.moved(remark.path, "") ?? remark.path));
      const row = mine ? privateOther : other;
      row.seen++;
      if (wait) row.waiting++; else row.unread++;
      (mine ? personal : shared).remarks.push(remark);
      if (!mine) warnings.add(remark.is);
    };
    let steps = 0;
    const pause = async (force = false) => {
      caller.signal.throwIfAborted();
      if (!force && ++steps % 64 !== 0) return;
      const row = counts.at(-1)!;
      caller.importProgress?.({ ...row });
      host.progress(row);
      await host.pause();
      caller.signal.throwIfAborted();
    };
    const ended = AbortSignal.any([caller.signal]);
    ended.onabort = report;
    try {
      if (edition === "none") return done("skipped");
      if (caller.by.agent || (host.workspace === "team" || edition !== "personal") && (host.workspace !== "team" || !host.maintainer)) {
        warnings.add("maintainer-required");
        return done("partial");
      }
      if (!await host.settled()) { warnings.add("sync-pending"); return done("partial"); }
      await pause(true);
      const apply = async (store: OldSource["edition"], kind: OldKind, input: OldSource, read: OldKind["read"]) => {
        const { writer } = kind, row = count(writer.of.id), operation = host.workspace === "team" ? writer.team : writer.solo;
        counts.push(row);
        const absent = new Map<string, string>(), field = Object.keys(writer.of.key)[0]!;
        for (const record of caller.all(writer.of, "shared")) {
          await pause();
          const origin = record.$.made.old;
          if (origin && (origin.edition === store || kind.projects && edition === "mixed")) absent.set(record[field] as string, origin.place);
        }
        const local = count(row.kind);
        personal.counts.push(local);
        const take = async (item: Reading<AnyCollection>) => {
          const path = "remark" in item ? item.remark.path : item.record.place;
          const mine = item.private || !!path && input.private(path);
          const stats = mine ? local : row, book = mine ? personal : shared;
          if ("remark" in item) {
            book.remarks.push(item.remark);
            if (item.waiting) { stats.seen++; stats.waiting++; }
            else if (item.unread) { stats.seen++; stats.unread++; }
            if (item.waiting || item.unread || item.remark.is !== "decided") book.warnings.add(item.remark.is);
            if (!mine) host.progress(row);
            return;
          }
          const { record, deletedAt } = item;
          let key = item.key;
          const write = async (old: OldRecord<AnyCollection>, hold = false) => {
            const { out } = await caller.call(operation, { key, ...(mine && { private: true }), ...(hold && { hold: true }), record: { ...old, edition: old.edition ?? store } }, { dry: dryRun });
            if (typeof out === "string") return out;
            key = out.key;
            return out.outcome;
          };
          try {
            let outcome = await write(record, Boolean(item.hold));
            let changed = outcome === "taken" || outcome === "taken-review";
            if (outcome === "private-collision") {
              local.seen++;
              local.waiting++;
              personal.remarks.push({ is: outcome, says: collision, id: key, path: record.place, words: canonical(record) });
              return;
            }
            if (outcome === "review" || outcome === "taken-review") {
              book.warnings.add("review");
              book.remarks.push({ is: "review", id: key, path: record.place, says: rights, words: canonical(record.values) });
            }
            if (item.also?.length && outcome !== "deleted-here" && outcome !== "no-predecessor" && outcome !== "earlier") {
              for (const extra of item.also) {
                const next = await write(extra);
                changed ||= next === "taken" || next === "taken-review";
                if (next === "review" || next === "taken-review") {
                  book.warnings.add("review");
                  book.remarks.push({ is: "review", id: key, path: extra.place, says: rights, words: canonical(extra.values) });
                }
                if (next === "deleted-here" || next === "no-predecessor" || next === "earlier") { outcome = next; break; }
                if (next === "taken" || next === "taken-review") outcome = next;
              }
            }
            if (deletedAt !== undefined && outcome !== "deleted-here" && outcome !== "already-deleted" && outcome !== "earlier") {
              if (!dryRun) outcome = await write({ from: record.from, place: record.place, at: deletedAt, ...(item.deletedRev && { rev: item.deletedRev }), values: null });
              changed ||= outcome === "taken";
            }
            if (outcome === "deleted-here" || outcome === "no-predecessor" || outcome === "earlier") {
              stats.waiting++;
              book.warnings.add(outcome);
              book.remarks.push({ is: outcome, says: outcome === "deleted-here" ? removed : outcome === "earlier" ? earlier : waiting, id: key, path: record.place, words: canonical(record) });
            } else {
              if (outcome === "already-deleted" || (record.values === null || deletedAt !== undefined) && (outcome === "taken" || dryRun)) stats.deleted++;
              else stats.here++;
              absent.delete(key);
              book.keys.add(key);
              if (changed && !dryRun) { stats.added++; book.added.add(key); }
            }
            if (plain(item.later)) {
              const fields = Object.entries(item.later).filter(([, value]) => Array.isArray(value) ? value.length : value != null && value !== "");
              if (fields.length) {
                book.later.set(key, item.later);
                for (const [field] of fields) book.pending.add(row.kind.split(".")[0] + "." + field);
              }
            }
          } catch (error) {
            if (!(error instanceof Refusal) || caller.signal.aborted || ["cancelled", "over", "uncertain"].includes(error.code)) throw error;
            if (error.code === "private") {
              stats.waiting++;
              book.warnings.add(error.code);
              book.remarks.push({ is: error.code, says: error.says, id: key, path: record.place });
            } else {
              stats.unread++;
              book.warnings.add(error.code);
              book.remarks.push({ is: error.code, says: error.says, id: key, path: record.place, words: canonical(record) });
            }
          }
          stats.seen++;
          if (!mine) host.progress(row);
        };
        const batch = new Map<string, Reading<AnyCollection>>();
        const flush = async () => {
          const results = await Promise.allSettled([...batch.values()].map(take));
          batch.clear();
          for (const result of results) if (result.status === "rejected") throw result.reason;
          await pause(true);
        };
        const retained = (key: string, place: string) => absent.get(key) === place && absent.delete(key);
        const imported = (key: string) => absent.has(key);
        for await (const item of read({ ...input, retained, imported })) {
          if ("remark" in item) { await pause(); await take(item); continue; }
          absent.delete(item.key);
          if (batch.has(item.key)) await flush();
          batch.set(item.key, item);
          if (row.seen + local.seen === 0 || batch.size === 10) await flush();
        }
        if (batch.size) await flush();
        for (const [id, path] of absent) {
          await pause();
          warnings.add("missing");
          remarks.push({ is: "missing", says: missing, id, path });
        }
      };
      for (const { store, kinds: readers, source } of await sources(host, edition, kinds, note, pause, apply, dryRun)) {
        for (const kind of readers) {
          const { input, read } = source(kind);
          await apply(store, kind, input, read);
        }
      }
      return done(warnings.size || pending.size || dryRun ? "partial" : "done");
    } finally {
      ended.onabort = null;
      report();
    }
  };
}
