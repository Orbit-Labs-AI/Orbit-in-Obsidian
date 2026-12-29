import { earlierActions, lifecyclePath } from "../../contracts/old-lifecycle.ts";
import { canRegisterPath, oldFileWriter, type registeredFiles } from "../../contracts/document.ts";
import type { OldKind, OldFile } from "../../contracts/old-records.ts";
import { sha256 } from "../../kernel/index.ts";
import { earlierChecks, earlierMove, oldDocuments, type EarlierMove } from "../../shared/old-documents.ts";
import { UUID, timeOf } from "../../shared/old.ts";

const uncertain = { zh: "旧笔记的变更记录无法核实，请对照原文件。", en: "This note’s earlier history could not be verified. Check the original file." };
const issue = (file: OldFile) => ({ private: true, unread: true, remark: { is: "document", path: file.path, words: file.text, says: uncertain } });

function verified(file: OldFile, event: EarlierMove) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(event.commit) || !file.path.endsWith("/" + event.id + ".json") || event.doc && !UUID.test(event.doc)) return false;
  const h = sha256(JSON.stringify([event.commit, event.event, event.from]));
  return event.id === `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const oldFiles: OldKind<typeof registeredFiles> = {
  before: "files",
  writer: oldFileWriter, feature: oldFileWriter.team.feature, accepts: path => oldDocuments.test(path),
  inspects: path => lifecyclePath(path),
  async *read(source) {
    for await (const one of earlierActions(source, earlierChecks)) {
      if (!("key" in one) || !one.to) continue;
      const key = `file:${one.key.slice(5)}` as const, existing = source.file(one.to, one.entry.at);
      if (existing && existing !== key) continue;
      yield { key, private: one.private, record: { ...one.record, values: { path: one.to, gone: false, sharedKeys: [] } } };
    }
    if (source.edition !== "team") return;
    const histories = new Map<string, { file: OldFile; event: EarlierMove }[]>();
    for await (const file of source.files(path => oldDocuments.test(path))) {
      const event = earlierMove(file.text);
      if (!event || !canRegisterPath(event.from) || event.to && !canRegisterPath(event.to) || !verified(file, event) || event.by && !source.person(event.by)) { yield issue(file); continue; }
      const id = event.doc || event.from;
      const group = histories.get(id) ?? [];
      group.push({ file, event });
      histories.set(id, group);
    }
    for (const history of histories.values()) {
      await source.pause();
      history.sort((a, b) => timeOf(a.event.at) - timeOf(b.event.at));
      const { event, file } = history.at(-1)!;
      const path = event.to ?? event.from, gone = event.event === "deleted";
      if (history.some(({ event: other }) => other.at === event.at && (other.to !== event.to || other.event !== event.event)) ||
          gone === source.isHere(path)) { yield issue(file); continue; }
      const key = `file:${event.doc || event.id}` as const, existing = source.file(path, event.at);
      if (existing && existing !== key) continue;
      const person = event.by && source.person(event.by);
      const signed = { at: event.at, ...(person && { by: { person } }) };
      yield { key, private: history.some(({ event }) => source.private(event.from) || !!event.to && source.private(event.to)),
        record: { from: "team:document", place: file.path, ...signed, made: signed, values: { path, gone, sharedKeys: [] } } };
    }
  },
};
