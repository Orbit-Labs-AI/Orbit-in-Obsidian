import { readConflict, type ConflictChoice, type ConflictIssue } from "../../../contracts/conflict.ts";
import type { Of } from "../../../kernel/index.ts";
import {
  ActionRow, asWritten, Button, Diff, Disclosure, fill, h, PersonMark, sentence, Time, UnfoldingAction,
  type Child, type Fold, type Words,
} from "../../../ui/index.ts";

export type Comparison = Of<typeof readConflict.output>;
type Take = ConflictChoice["take"];
type Side = ConflictIssue["first"];
const version = { first: ["第一版", "First version"], second: ["第二版", "Second version"] } as const;
const labels: Record<Take, Words> = {
  first: ["保留第一版", "Keep first"], second: ["保留第二版", "Keep second"],
  both: ["两版都保留", "Keep both"], current: ["保留笔记现在的内容", "Keep what is in the note now"],
};
const file: Words = ["保留文件", "Keep file"];
const remove: Words = ["移到回收站", "Move to trash"];
const deleted = (item: Side) => item.sum === null && item.words === null && !item.copy;
const lf = (words: string) => words.replace(/\r\n?/g, "\n");

function author({ person, device, at }: Side["by"], me: string): Child {
  const who = person ? h(PersonMark, { name: person, kind: person === me ? "me" : "person" }) : device;
  return [who, who && at ? " · " : null, at && h(Time, { at })];
}

function label(issue: ConflictIssue, take: Take) {
  if (issue.kind === "deleted" && (take === "first" || take === "second")) return deleted(issue[take]) ? remove : file;
  return labels[take];
}

function wording(item: Side, side: "first" | "second"): Words {
  if (deleted(item)) return fill(["{version}已删除文件", "{version}: file deleted"], { version: version[side] });
  if (item.words === "") return fill(["{version}为空", "{version}: empty"], { version: version[side] });
  return version[side];
}

export function versions(
  shown: Comparison, me: string, saving: boolean,
  choose: (take: Take) => Promise<void>, open: (path: string) => Promise<void>, beside?: () => Promise<void>,
) {
  const { issue, entry, allowed, current, picks, review } = shown;
  const { first, second, anchor } = issue;
  const source = (item: Side) => item.by.person || item.by.device || item.by.at;
  const before = first.words === null ? null : lf(first.words), after = second.words === null ? null : lf(second.words);
  const same = before !== null && before === after;
  const plain = before !== null && after !== null && !same;
  const blocked: Words | undefined = saving ? ["正在保存选择。", "Saving your choice."] : undefined;
  const action = (take: Take) => h(Button, {
    key: take, label: label(issue, take), blocked, onPress: () => choose(take),
    tone: label(issue, take) === remove ? "danger" : take === allowed[0] ? "main" : "quiet",
  });
  const onlyCurrent = allowed.length === 1 && allowed[0] === "current";
  const folds: Fold[] = [];
  if (anchor?.pointer?.length) {
    const field = anchor.pointer.map(part => typeof part === "string" ? part : part.title || part.id).join(" · ");
    if (field) folds.push({ id: "field", says: ["冲突位置", "Field"], draw: () => sentence(["{field}", "{field}"], { field: asWritten(field) }) });
  }
  if (!onlyCurrent && review && allowed.includes("current") && current !== before && current !== after) {
    folds.push({ id: "current", says: ["笔记现在的内容", "Now in the note"], draw: () => [
      !!current && sentence(["{now}", "{now}"], { now: asWritten(current) }), action("current"),
    ] });
  }
  if (picks.length) folds.push({
    id: "choices", waits: true, says: ["离线时的选择不同", "Different choices were made offline"],
    draw: () => picks.map(({ choice, by }) => sentence(["{who}：{choice}", "{who}: {choice}"], {
      who: by.person || by.device || by.at ? author(by, me) : ["未知设备", "Unknown device"], choice: label(issue, choice.take),
    }, "side")),
  });
  const names = { before: wording(first, "first"), after: wording(second, "second") };
  const details = (side: Side, name: Words) => {
    if (side.copy) {
      const copy = side.copy.path;
      if (beside) return sentence(["{version}：{path}", "{version}: {path}"], { version: name, path: asWritten(copy) });
      return h(Button, { label: fill(["打开{version}：{path}", "Open {version}: {path}"], { version: name, path: copy }), blocked, onPress: () => open(copy) });
    }
    return sentence(["{version}：{words}", "{version}: {words}"], {
      version: name, words: side.words ? asWritten(side.words) : deleted(side) ? ["已删除", "Deleted"] : ["空", "Empty"],
    });
  };
  return [
    !!(source(first) || source(second)) && sentence(["第一版：{first}　第二版：{second}", "First: {first} · Second: {second}"], {
      first: source(first) ? author(first.by, me) : ["未知", "Unknown"],
      second: source(second) ? author(second.by, me) : ["未知", "Unknown"],
    }, "side"),
    plain ? h(Diff, { key: entry.conflict, before, after, names }) : [details(first, version.first), details(second, version.second)],
    onlyCurrent && !!current && sentence(["笔记现在的内容：{now}", "Now in the note: {now}"], { now: asWritten(current) }),
    folds.length > 0 && h(Disclosure, { label: ["核对详情", "Review details"], place: "sync.conflict", folds }),
    h(ActionRow, {
      label: ["保留哪个版本", "Which version to keep"],
      end: beside ? h(Button, { label: ["并排打开两版", "Open side by side"], blocked, onPress: beside })
        : h(UnfoldingAction, { label: ["打开笔记", "Open note"], icon: "file-text", toward: "start", blocked, onPress: () => open(entry.path) }),
    }, !!review && allowed.filter(take => take !== "current" || onlyCurrent).map(action)),
  ];
}
