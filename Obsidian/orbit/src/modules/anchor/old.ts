import { oldAnchor } from "../../contracts/comment.ts";
import { oldPassage, oldPassagesWriter, type passages, type OldPassage } from "../../contracts/anchor.ts";
import type { OldFile, OldKind, OldRemark } from "../../contracts/old-records.ts";
import { digest, type Key } from "../../kernel/index.ts";
import { acceptsPost, discussions, earlier, hints, login, signed, unread, validId, withHistory } from "../../shared/old-discussion.ts";
import { canonical, plain, sha256 } from "../../shared/old.ts";

type Hint = { file: OldFile; value: Record<string, unknown> };

function evidence(a: Record<string, unknown>, origin?: unknown, range?: unknown): OldPassage | undefined {
  if (typeof a.quote !== "string" || !a.quote.trim() || typeof a.from !== "number" || a.to !== a.from + a.quote.length
    || typeof a.textHash !== "string" || !/^[a-f0-9]{64}$/.test(a.textHash)) return;
  const details = plain(range) && range.anchor === sha256(canonical(a)) ? range : undefined;
  const read = oldPassage.check({
    text: a.textHash, from: a.from, quote: a.quote, before: a.prefix, after: a.suffix,
    length: details?.length ?? a.quote.length, headings: plain(origin) ? origin.headings : [],
  });
  return read.ok && read.value.length >= a.quote.length ? read.value : undefined;
}

export const oldPassages: OldKind<typeof passages> = {
  feature: oldPassagesWriter.team.feature, writer: withHistory(oldPassagesWriter),
  accepts: (path, event) => acceptsPost(path, event) || hints.test(path),
  async *read(source) {
    const selected = new Map<string, Hint[]>(), remarks: OldRemark[] = [];
    const roots = await discussions(source, remarks, (file, value) => {
      if (value.source === "mapped" || value.source === "confirmed") return true;
      if (value.source !== "selected" || !validId(value.topicId) || !login(value.writer)) return false;
      if (!selected.has(value.topicId)) selected.set(value.topicId, []);
      selected.get(value.topicId)!.push({ file, value });
      return true;
    });
    for (const remark of remarks) if (remark.path && hints.test(remark.path)) yield { remark, unread: true };
    for (const { root, place, on, hidden } of roots) {
      const current = root.state.values.anchor;
      if (!plain(current) || current.kind !== "range") continue;
      const key = oldAnchor(root.id), file = on as Key<"file">, made = signed(root.first);
      const base = { from: source.edition + ":anchors", place, made, marks: { file: digest(place) } };
      const events = root.events.filter(e => plain(e.patch.anchor)).sort(earlier);
      let first: OldPassage | undefined;
      for (const e of events) {
        const read = evidence(e.patch.anchor as Record<string, unknown>, e.patch.origin, e.patch.range);
        if (!read) { if (!hidden) yield { remark: unread(e), unread: true }; continue; }
        first ??= read;
        yield { key, private: hidden, record: { ...base, ...signed(e), values: { file, old: { first, last: first === read ? null : read } } } };
      }
      if (!first) continue;
      const choices = selected.get(root.id) ?? [];
      for (const hint of choices.sort((a, b) => String(a.value.at).localeCompare(String(b.value.at)))) {
        const h = hint.value;
        if (h.anchorHash !== sha256(canonical(current)) || h.path !== place) continue;
        const last = evidence(h);
        if (!last) { if (!hidden) yield { remark: unread(hint.file), unread: true }; continue; }
        yield { key, private: hidden, record: {
          ...base, by: { person: h.writer as string }, at: h.at as string, values: { file, old: { first, last } },
        } };
      }
    }
  },
};
