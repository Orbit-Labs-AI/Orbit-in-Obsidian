import { conflictLimits, conflicts, oldConflictWriter } from "../../../contracts/conflict.ts";
import type { OldKind, OldSource, Reading } from "../../../contracts/old-records.ts";
import { canonical, plain, UUID } from "../../../shared/old.ts";
import { sha256 } from "../../../kernel/index.ts";

const accepts = (path: string) => /^(?:Agent\/collaboration\/conflicts|Collaboration\/state\/conflicts)\/[^/]+\.json$/i.test(path);
const unreadable = {
  en: "This conflict could not be imported. Its original file is unchanged.",
  zh: "未能导入这条冲突记录，原文件保持不变。",
};
const disputed = {
  en: "Two old conflicts share an ID but have different contents. Compare their original files.",
  zh: "两条旧冲突记录的编号相同，内容却不同。请对比原文件。",
};

function isCopy(copy: string, path: string) {
  const dot = path.lastIndexOf("."), stem = dot > path.lastIndexOf("/") + 1 ? path.slice(0, dot) : path;
  const prefix = stem + " (conflict ", suffix = ")" + path.slice(stem.length);
  return copy.startsWith(prefix) && copy.endsWith(suffix) &&
    /^[^/\\]+ \d{4}-\d\d-\d\d \d{4}$/.test(copy.slice(prefix.length, -suffix.length));
}

const encoder = new TextEncoder();
export function legacyConflict(text: string, source?: OldSource) {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return; }
  if (!plain(value) || value.schema !== 1 || typeof value.id !== "string" || !UUID.test(value.id)) return;
  const { path, id, kind, deletedBy, copyPath = "", oursLogin, theirsLogin, at: time } = value;
  if (typeof path !== "string" || !path || !conflicts.fields.path.check(path).ok || typeof copyPath !== "string" || copyPath && !isCopy(copyPath, path)) return;
  const { base, ours, theirs, quote, prefix = "", suffix = "", line = 0, from = 0, to = from, pointer } = value;
  if (![base, ours, theirs, quote].every(s => typeof s === "string" && s.isWellFormed() && encoder.encode(s).length <= conflictLimits.passage)) return;
  if (typeof from !== "number" || typeof to !== "number" || from > to) return;
  const at = typeof time === "number" && time > 0 && Number.isFinite(new Date(time).getTime()) ? new Date(time).toISOString() : null;
  const by = (author: unknown) => ({ at, device: null, person: source && typeof author === "string" && author ? source.person(author) : null });
  const absent = kind === "deleted" ? deletedBy === "ours" ? "ours" : "theirs" : null;
  const side = (author: unknown, words: unknown, copy: string) => ({
    by: by(author), words, sum: typeof words === "string" ? sha256(words) : null, copy: copy ? { path: copy, sum: "" } : null,
  });
  const parsed = conflicts.fields.issue.check({
    kind, file: source && at ? source.file(path, at) : null, base,
    first: side(oursLogin, absent === "ours" || kind === "binary" ? null : ours, ""),
    second: side(theirsLogin, absent === "theirs" || kind === "binary" || copyPath && !theirs ? null : theirs, copyPath),
    anchor: { reason: absent ? "deletion" : "changed", quote, prefix, suffix, line, from, to, ...(pointer != null && { pointer }) },
  });
  if (!parsed.ok) return;
  return { id, path, issue: parsed.value, at };
}

export const oldConflicts: OldKind<typeof conflicts> = {
  feature: oldConflictWriter.team.feature, writer: oldConflictWriter, accepts,
  async *read(source): AsyncGenerator<Reading<typeof conflicts>> {
    if (source.edition !== "team") return;
    const seen = new Map<string, string>();
    for await (const file of source.files(accepts)) {
      const old = legacyConflict(file.text, source);
      if (!old) {
        yield { private: true, unread: true, remark: { is: "damaged", path: file.path, says: unreadable, words: file.text } };
        continue;
      }
      const { id, path, issue, at } = old;
      const values = { path, issue };
      const previous = seen.get(id), sum = sha256(canonical(values));
      if (previous) {
        if (previous !== sum) yield { private: true, unread: true, remark: { is: "version", path: file.path, says: disputed, words: file.text } };
        continue;
      }
      seen.set(id, sum);
      yield {
        key: `conflict:old-${id}`, private: source.private(path) || !!issue.second.copy && source.private(issue.second.copy.path),
        record: { from: "sync.old-conflicts:" + id, place: file.path, edition: "team", ...(at && { at }), values },
      };
    }
  },
};
