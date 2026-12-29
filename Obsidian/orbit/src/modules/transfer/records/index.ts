import type { ImportCount, OldKind, OldRemark, Reading, RecordHost } from "../../../contracts/old-records.ts";
import { Refusal, type AnyCollection, type Caller, type Eye, type OldRecord } from "../../../kernel/index.ts";
import { canonical, plain } from "../../../shared/old.ts";
import { sources } from "./source.ts";

interface Request { edition: "team" | "personal" | "mixed" | "none"; missingFields: readonly string[]; dryRun: boolean }
const removed = { en: "This was deleted here. Review the later old version before restoring anything.", zh: "此处已删除这条记录，请核对旧版中的后续修改，再决定是否恢复。" };
const missing = { en: "This record was not found in the old store. It has not been deleted here.", zh: "旧存储中未找到这条记录，这里仍然保留。" };
const earlier = { en: "Another device brought a different version. Review these earlier words before using them.", zh: "另一台设备已导入不同的版本。请先核对这份较早的内容，再决定是否采用。" };
const rights = { en: "Review the proposed change of rights. The old record cannot grant access.", zh: "请核对旧记录提出的权限变更。旧记录不能授予权限。" };
const waiting = { en: "The version before this deletion has not arrived.", zh: "删除前的版本尚未到达。" };
const count = (kind: string): ImportCount => ({ kind, seen: 0, here: 0, added: 0, deleted: 0, waiting: 0, unread: 0 });

export function recordMigrator(host: RecordHost, caller: Caller & Pick<Eye, "all" | "importProgress">, kinds: readonly OldKind[]) {
  return async ({ edition, missingFields, dryRun }: Request) => {
    const keys = new Set<string>(), added = new Set<string>(), warnings = new Set<string>(), pending = new Set(missingFields);
    const remarks: OldRemark[] = [], later = new Map<string, unknown>(), other = count("unclaimed"), counts = [other];
    const done = (status: "done" | "partial" | "skipped") =>
      ({ status, keys: [...keys], added: [...added], pendingFields: [...pending], warnings: [...warnings] });
    let reported = false;
    const report = () => {
      if (reported) return;
      reported = true;
      host.report({ counts, remarks, later });
    };
    const note = (remark: OldRemark, wait = false) => {
      other.seen++;
      if (wait) other.waiting++; else other.unread++;
      remarks.push(remark);
      warnings.add(remark.is);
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
      const personalNotes = edition === "mixed" ? new Map<string, string>() : undefined;
      for (const store of edition === "mixed" ? ["team", "personal"] as const : [edition] as const) {
        const source = await sources(host, store, kinds, note, pause, personalNotes);
        if (store === "personal") personalNotes?.clear();
        for (const kind of kinds) {
          const { input, read } = source(kind), { writer } = kind, row = count(writer.of.id), operation = host.workspace === "team" ? writer.team : writer.solo;
          counts.push(row);
          const found = new Set<string>();
          const take = async (item: Reading<AnyCollection>) => {
            if ("remark" in item) {
              remarks.push(item.remark);
              if (item.unread) { row.seen++; row.unread++; }
              if (item.unread || item.remark.is !== "decided") warnings.add(item.remark.is);
              host.progress(row);
              return;
            }
            const { key, record, deletedAt } = item;
            if (item.private || input.private(record.place)) {
              row.seen++;
              row.waiting++;
              warnings.add("private");
              host.progress(row);
              return;
            }
            if (plain(item.later)) {
              const fields = Object.keys(item.later).filter(k => {
                const value = (item.later as Record<string, unknown>)[k];
                return Array.isArray(value) ? value.length : value != null && value !== "";
              });
              if (fields.length) {
                later.set(key, item.later);
                for (const field of fields) pending.add(row.kind.split(".")[0] + "." + field);
              }
            }
            const write = async (old: OldRecord<AnyCollection>) => (await caller.call(operation, { key, record: { ...old, edition: store } }, { dry: dryRun })).out;
            try {
              let outcome = await write(record), changed = outcome === "taken" || outcome === "taken-review";
              if (outcome === "review" || outcome === "taken-review") {
                warnings.add("review");
                remarks.push({ is: "review", id: key, path: record.place, says: rights, words: canonical(record.values) });
              }
              if (deletedAt !== undefined && outcome !== "deleted-here" && outcome !== "already-deleted") {
                if (!dryRun) outcome = await write({ from: record.from, place: record.place, at: deletedAt, ...(item.deletedRev && { rev: item.deletedRev }), values: null });
                changed ||= outcome === "taken";
              }
              if (outcome === "deleted-here" || outcome === "no-predecessor" || outcome === "earlier") {
                row.waiting++;
                warnings.add(outcome);
                remarks.push({ is: outcome, says: outcome === "deleted-here" ? removed : outcome === "earlier" ? earlier : waiting, id: key, path: record.place, words: canonical(record) });
              } else {
                if (outcome === "already-deleted" || (record.values === null || deletedAt !== undefined) && (outcome === "taken" || dryRun)) row.deleted++;
                else row.here++;
                keys.add(key);
                if (changed && !dryRun) { row.added++; added.add(key); }
              }
            } catch (error) {
              if (!(error instanceof Refusal) || !["invalid", "too-large", "too-many"].includes(error.code)) throw error;
              row.unread++;
              warnings.add(error.code);
              remarks.push({ is: "damaged", says: error.says, id: key, path: record.place, words: canonical(record) });
            }
            row.seen++;
            host.progress(row);
          };
          const batch = new Map<string, Reading<AnyCollection>>();
          const flush = async () => {
            const results = await Promise.allSettled([...batch.values()].map(take));
            batch.clear();
            for (const result of results) if (result.status === "rejected") throw result.reason;
            await pause(true);
          };
          for await (const item of read(input)) {
            if ("remark" in item) { await pause(); await take(item); continue; }
            found.add(item.key);
            if (batch.has(item.key)) await flush();
            batch.set(item.key, item);
            if (row.seen === 0 || batch.size === 32) await flush();
          }
          if (batch.size) await flush();
          const field = Object.keys(writer.of.key)[0]!;
          for (const record of caller.all(writer.of, "shared")) {
            await pause();
            const origin = record.$.made.old, id = record[field] as string;
            if (origin?.edition !== store || record.$.private || found.has(id)) continue;
            warnings.add("missing");
            remarks.push({ is: "missing", says: missing, id, path: origin.place });
          }
        }
      }
      return done(warnings.size || pending.size || dryRun ? "partial" : "done");
    } finally {
      ended.onabort = null;
      report();
    }
  };
}
