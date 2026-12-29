import { oldAnchor } from "../../contracts/comment.ts";
import { oldPassage, oldPassagesWriter, type passages, type OldPassage } from "../../contracts/anchor.ts";
import type { OldFile, OldKind, Reading } from "../../contracts/old-records.ts";
import { digest, same, type Key, type Look } from "../../kernel/index.ts";
import {
  acceptsAdmin, acceptsPost, discussions, hints, isPrivatePath, login, signed, unread, validId, waitingRemark,
  type CommentEvent,
} from "../../shared/old-discussion.ts";
import { canonical, plain, timeOf } from "../../shared/old.ts";
import { sha256 } from "../../kernel/index.ts";

type Hint = { file: OldFile; value: Record<string, unknown> };

function rangeOfAnchor(anchor: Record<string, unknown>, range: unknown, events: readonly CommentEvent[]): Record<string, unknown> | undefined {
  if (!plain(range)) return undefined;
  const key = sha256(canonical(anchor));
  if (range.anchor === key) return range;
  const chosen = events.find(e => plain(e.patch.anchor) && sha256(canonical(e.patch.anchor)) === range.anchor)?.patch.anchor;
  return plain(chosen) && sha256(canonical({ ...chosen, path: anchor.path })) === key ? { ...range, anchor: key } : undefined;
}

function evidence(a: Record<string, unknown>, origin?: unknown, range?: Record<string, unknown>): OldPassage | undefined {
  if (typeof a.quote !== "string" || !a.quote.trim() || typeof a.from !== "number" || a.to !== a.from + a.quote.length
    || typeof a.textHash !== "string" || !/^[a-f0-9]{64}$/.test(a.textHash)) return;
  const read = oldPassage.check({
    text: a.textHash, from: a.from, quote: a.quote, before: a.prefix, after: a.suffix,
    length: range?.length ?? a.quote.length, headings: plain(origin) ? origin.headings : [],
  });
  return read.ok && read.value.length >= a.quote.length ? read.value : undefined;
}

export function oldPassages(_look: Look): OldKind<typeof passages> {
  return {
    feature: oldPassagesWriter.team.feature,
    writer: oldPassagesWriter,
    accepts: (path, event) => acceptsPost(path, event) || acceptsAdmin(path, event) || hints.test(path),
    async *read(source) {
      const selected = new Map<string, Hint[]>(), hintRemarks: Reading<typeof passages>[] = [];
      const { discussions: roots, remarks } = await discussions(source, (file, value, privatePathOf) => {
        if (!hints.test(file.path)) return true;
        if (value.source === "mapped" || value.source === "confirmed") return true;
        if (value.source !== "selected" || !validId(value.topicId) || !login(value.writer)
          || typeof value.at !== "string" || !Number.isFinite(timeOf(value.at))) {
          const hintPath = typeof value.path === "string" ? value.path : undefined;
          const refId = typeof value.topicId === "string" ? value.topicId : undefined;
          const priv = (hintPath && isPrivatePath(source, hintPath) ? hintPath : undefined) ?? (refId ? privatePathOf(refId) : undefined);
          hintRemarks.push(priv ? waitingRemark(priv, true) : { remark: unread(file), unread: true });
          return true;
        }
        let list = selected.get(value.topicId);
        if (!list) selected.set(value.topicId, list = []);
        list.push({ file, value });
        return true;
      });
      for (const item of remarks) if ("remark" in item && item.remark.path && hints.test(item.remark.path)) yield item;
      for (const item of hintRemarks) yield item;
      let work = 0;
      for (const { root, place, on, hidden } of [...roots].sort((a, b) => a.root.id.localeCompare(b.root.id))) {
        if (++work % 64 === 0) await source.pause();
        const current = root.state.values.anchor;
        if (!plain(current) || current.kind !== "range") continue;
        const key = oldAnchor(root.id);
        if (!on) {
          yield waitingRemark(place, hidden, key);
          continue;
        }
        const file = on as Key<"file">, made = signed(root.first);
        const base = { from: source.edition + ":anchors", place, made, marks: { file: digest(place) } };
        const anchorEvents = root.events.filter(e => plain(e.patch.anchor));
        let first: OldPassage | undefined, latest: OldPassage | undefined, latestStamp = made, activeRange: unknown;
        let rev = 0;
        for (const e of anchorEvents) {
          if ("range" in e.patch) activeRange = e.patch.range;
          const a = e.patch.anchor as Record<string, unknown>;
          if (a.kind === "document") continue;
          const matchedRange = rangeOfAnchor(a, activeRange ?? root.state.values.range, anchorEvents);
          const read = evidence(a, e.patch.origin ?? root.first.patch.origin, matchedRange);
          if (!read) {
            if (hidden) yield waitingRemark(place, true);
            else yield { remark: unread(e), unread: true };
            continue;
          }
          rev++;
          if (!first) first = read;
          else if (!same(read, first)) latest = read;
          latestStamp = signed(e);
        }
        if (!first) continue;
        const currentHash = sha256(canonical(current));
        const choices = (selected.get(root.id) ?? []).slice().sort((a, b) => timeOf(String(a.value.at)) - timeOf(String(b.value.at)) || String(a.value.at).localeCompare(String(b.value.at)));
        for (const hint of choices) {
          const h = hint.value;
          const hintPath = typeof h.path === "string" ? h.path : "";
          const hintAt = String(h.at);
          const hintHidden = hidden || isPrivatePath(source, hintPath, hintAt);
          if (h.anchorHash !== currentHash) continue;
          if (!hintPath || source.file(hintPath, hintAt) !== on) continue;
          const read = evidence(h);
          if (!read) {
            if (hintHidden) yield waitingRemark(hintPath || place, true);
            else yield { remark: unread(hint.file), unread: true };
            continue;
          }
          rev++;
          latest = same(read, first) ? undefined : read;
          latestStamp = { by: { person: h.writer as string }, at: hintAt };
        }
        yield {
          key, private: hidden,
          record: {
            ...base, ...latestStamp, rev,
            values: { file, old: { first, last: latest ?? null } },
          },
        };
      }
    },
  };
}
