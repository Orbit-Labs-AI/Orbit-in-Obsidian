import { readConflict, type ConflictChoice, type ConflictIssue } from "../../../contracts/conflict.ts";
import { heldActions } from "../../../contracts/sync.ts";
import type { Of } from "../../../kernel/index.ts";
import {
  ActionRow, asWritten, Button, Diff, Disclosure, fill, h, pair, Pair, PersonMark, sentence, Time, UnfoldingAction,
  type Child, type Fold, type Half, type Words,
} from "../../../ui/index.ts";

export type Comparison = Of<typeof readConflict.output>;
type Take = ConflictChoice["take"];
type Side = ConflictIssue["first"];
const words = {
  mine: ["采用我的版本", "Use my version"], theirs: ["采用{who}的版本", "Use {who}'s version"], this: ["采用这一版", "Use this version"],
  here: ["文件当前内容", "In the file now"], other: ["另一个版本", "Other version"], keep: ["保留文件当前内容", "Keep what is in the file"],
  both: ["两版都保留", "Keep both"], current: ["保留笔记现在的内容", "Keep what is in the note now"],
  file: ["保留文件", "Keep file"], remove: ["移到回收站", "Move to trash"],
  deleted: ["已删除这个文件。", "Deleted this file."], empty: ["这里是空的。", "Nothing here."], unknown: ["未知设备", "Unknown device"],
  open: ["打开这一版", "Open this version"], place: ["位置：{place}", "Place: {place}"],
  offline: ["{who}：{choice}", "{who}: {choice}"],
  kept: ["{what}被替换的内容会在这台设备上保留 30 天。", "{what} What it replaces stays on this device for 30 days."],
  passage: ["两边都修改了同一处，请选择要保留的版本。", "Both sides changed the same passage. Choose the version to keep."],
  whole: ["两边都修改了这个文件，请选择要保留的版本。", "Both sides changed this file. Choose the version to keep."],
  gone: ["一边修改了这个文件，另一边删除了它。请选择要保留的结果。", "One side changed this file, the other deleted it. Choose which result to keep."],
  moved: ["两边移动或重命名了这个文件，请选择要保留的结果。", "Both sides moved or renamed this file. Choose which result to keep."],
  since: ["这一处后来又有修改。可以保留现在的内容，也可以打开笔记继续编辑。", "This passage has changed since. Keep what is there now, or open the note to edit it."],
} as const satisfies Record<string, Words>;
const deleted = (item: Side) => item.sum === null && item.words === null && !item.copy;
const lf = (text: string) => text.replace(/\r\n?/g, "\n");
/** The name of a note as people know it, without its folders and its ending. */
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");

function author({ person, device, at }: Side["by"], me: string): Child {
  const known = { ...person && { person: h(PersonMark, { name: person, kind: person === me ? "me" : "person" }) }, ...device && { device: asWritten(device) }, ...at && { at: h(Time, { at }) } };
  const pattern = Object.keys(known).map(name => "{" + name + "}").join(" · ");
  return pattern ? sentence(asWritten(pattern), known, "side") : sentence(words.unknown, {}, "side");
}

/** A button says whose version it takes: the person's, or the device's where one person has changed both. */
function useLabel(own: Side["by"], other: Side["by"], me: string): Words {
  if (own.person && own.person !== other.person) return own.person === me ? words.mine : fill(words.theirs, { who: own.person });
  return own.device && own.device !== other.device ? fill(words.theirs, { who: own.device }) : words.this;
}

function explained({ kind, first, second }: ConflictIssue): Words {
  if (kind === "deleted") return words.gone;
  return kind === "moved" ? words.moved : first.copy || second.copy ? words.whole : words.passage;
}

/** Two versions of equal rank: whose and when above each, its words with what differs, and its own button below. */
export function versions(
  shown: Comparison, me: string, saving: boolean,
  choose: (take: Take) => Promise<void>, open: (path: string) => Promise<void>, beside?: () => Promise<void>,
) {
  const { issue, entry, allowed, current, picks, review } = shown, { first, second, anchor } = issue;
  const before = first.words === null ? null : lf(first.words), after = second.words === null ? null : lf(second.words);
  const different = before !== null && after !== null && before !== after;
  const blocked: Words | undefined = saving ? ["正在保存选择。", "Saving your choice."] : undefined;
  const label = (take: Take): Words => {
    if (take === "both" || take === "current") return words[take];
    if (issue.kind === "deleted") return deleted(issue[take]) ? words.remove : words.file;
    return useLabel(issue[take].by, issue[take === "first" ? "second" : "first"].by, me);
  };
  const may = (take: Take) => !!review && allowed.includes(take), settled = allowed.length === 1 && allowed[0] === "current";
  const action = (take: Take, tone: "quiet" | "main" = "quiet", text = label(take)) => h(Button, { key: take, label: text, tone, blocked, onPress: () => choose(take) });
  const body = (item: Side, side: "before" | "after"): Child => {
    const diff = different && h(Diff, { key: entry.conflict, before, after, alone: side });
    const content = diff || (item.words ? sentence(asWritten("{text}"), { text: asWritten(lf(item.words)) }) : null);
    if (item.copy) {
      const { path } = item.copy;
      const file = beside ? sentence(asWritten("{path}"), { path: asWritten(path) })
        : h(Button, { label: words.open, icon: "file-text", blocked, onPress: () => open(path) });
      return [file, content];
    }
    return content || sentence(deleted(item) ? words.deleted : words.empty, {}, "side");
  };
  const anonymous = [first, second].every(({ by }) => !by.person && !by.device && !by.at);
  const firstText = anchor ? before : first.words, secondText = anchor ? after : second.words;
  const match = current === firstText ? "first" : current === secondText ? "second" : null;
  const distinct = firstText !== null && secondText !== null && firstText !== secondText;
  const inFile = anonymous && distinct && may("first") && may("second") ? match : null;
  const version = (take: "first" | "second"): Half => {
    const here = inFile === take;
    const use = inFile ? here ? words.keep : pair(heldActions.take) : label(take);
    return {
      head: inFile ? sentence(here ? words.here : words.other, {}, "side") : author(issue[take].by, me),
      body: body(issue[take], take === "first" ? "before" : "after"),
      act: may(take) && h(ActionRow, { label: use }, action(take, "quiet", use)),
    };
  };

  const folder = entry.path.slice(0, Math.max(0, entry.path.lastIndexOf("/"))), field = anchor?.pointer?.map(part => typeof part === "string" ? part : part.title || part.id).join(" · ");
  const place = [folder, field].filter(Boolean).join(" · ");
  const folds: Fold[] = [];
  if (!settled && may("current") && !match) {
    folds.push({ id: "current", says: ["笔记现在的内容", "Now in the note"], draw: () => [!!current && sentence(asWritten("{now}"), { now: asWritten(current) }), action("current")] });
  }
  if (picks.length) folds.push({
    id: "choices", waits: true, says: ["离线时的选择不同", "Different choices were made offline"],
    draw: () => picks.map(({ choice, by }) => sentence(words.offline, { who: author(by, me), choice: label(choice.take) }, "side")),
  });
  const says = explained(issue);
  return [
    sentence(settled ? words.since : review ? fill(words.kept, { what: says }) : says, {}),
    !!place && sentence(words.place, { place: asWritten(place) }, "side"),
    settled && !!current && sentence(asWritten("{now}"), { now: asWritten(current) }),
    h(Pair, {
      label: ["两个版本", "Two versions"],
      first: version(inFile ?? "first"), second: version(inFile === "second" ? "first" : "second"),
    }),
    folds.length > 0 && h(Disclosure, { label: ["核对详情", "Check details"], place: "sync.conflict", folds }),
    h(ActionRow, {
      label: ["其他选择", "Other choices"],
      end: beside ? h(Button, { label: ["并排打开两版", "Open side by side"], blocked, onPress: beside })
        : h(UnfoldingAction, { label: ["打开笔记", "Open note"], icon: "file-text", toward: "start", blocked, onPress: () => open(entry.path) }),
    }, settled && review ? action("current", "main") : may("both") && action("both")),
  ];
}
