import { edits, listPlaces, openAccess } from "../../contracts/access.ts";
import type { KindCode, ListRow, Values } from "../../contracts/component.ts";
import type { Of } from "../../kernel/index.ts";
import { say } from "../../shared/block/say.ts";
import { text } from "../../shared/block/values.ts";

export const accessBlock: KindCode<Values, Of<typeof listPlaces.output>> = {
  lines: {
    under: { words: { en: "Folder", zh: "文件夹" }, also: ["folder", "路径"], takes: text(1_000) },
  },
  wants: values => ({ ask: { read: listPlaces, with: { sharedOnly: true, ...typeof values["under"] === "string" && { under: values["under"] } } } }),
  shows(_, { answer }, here, title) {
    if (here.workspace !== "team") return { title, says: "", parts: [] };
    const names = (ids: readonly string[]) => ids.map(id => here.nameOf(id)).join(say(here, ", ", "、"));
    const rows: ListRow[] = answer.rows.slice(0, 50).map(row => {
      const scope = row.locked ? say(here, "Locked", "已锁定") : row.unconfirmed ? say(here, "Pending confirmation", "待确认")
        : row.edits === "chosen" ? names([...new Set([...row.owners, ...row.editors])]) || edits.owners[here.language]
        : row.edits ? edits[row.edits][here.language] : say(here, "Inherited", "沿用上级规则");
      return {
        id: row.path, text: row.path, level: 0, state: null, status: scope,
        facts: [names(row.owners), row.duty].filter(Boolean).map(text => ({ text })),
        ...!row.gone && !here.archived && { open: { does: openAccess.id, with: { path: row.path } } },
      };
    });
    return {
      title, says: answer.enforced ? say(here, "Edit rules are enforced", "强制执行编辑规则") : say(here, "Reminders only", "仅提醒"),
      parts: rows.length ? [{
        part: "list", head: say(here, "Folder or note", "文件夹或笔记"),
        facts: [say(here, "In charge", "负责人"), say(here, "Responsibility", "职责")], statusSaid: true,
        groups: [{ name: null, count: answer.all, rows }],
        ...(answer.all > rows.length && { more: { count: answer.all - rows.length, act: { does: listPlaces.id, with: { sharedOnly: true } } } }),
      }] : [],
      empty: say(here, "No rules here yet.", "此处尚未设置规则。"), alive: true,
    };
  },
};
