import { openItem } from "../../../contracts/detail.ts";
import {
  checkForget, confirmEntries, entries, forgetEntries, getEntry, lendEntries, memoryRefusals, mergeEntries, renameSubject, replaceEntry,
  shareEntry, unshareEntry, type Memory, type MemoryKey,
} from "../../../contracts/memory.ts";
import { digest, Refusal, undo, type ActId, type Day, type Revision, type Stay } from "../../../kernel/index.ts";
import { isDay, localDay } from "../../../shared/day.ts";
import {
  asWritten, confirm, DateField, fill, h, openDialog, pair, sentence, TextField, toast, withoutMarks,
  WritingField, written, type ConfirmSpec, type From, type Screens, type ToolbarAction, type Words,
} from "../../../ui/index.ts";
import { canForget, type teamEntries } from "../team.ts";
import { batches } from "./presentation.ts";

type PublicSources = ReturnType<typeof teamEntries>["publicSources"];
export type Actions = ReturnType<typeof memoryActions>;
type Seen = { readonly entry: MemoryKey; readonly revision: Revision };
const changed = { zh: "记忆已改变，请重新查看。", en: "The memory changed. Review it again." };
const limits: Words = ["Orbit 无法清除 Git 历史、同步版本、备份和离线设备上的副本。", "Orbit cannot erase Git history, sync versions, backups or copies on offline devices."];
const forgetLabel: Words = ["忘掉", "Forget"];
const entryOf = (row: Memory): Seen => ({ entry: row.key, revision: row.$.revision });

export async function reviewForget(stay: Stay, selected: readonly Seen[], done: (text: Words, act?: ActId, detail?: Words) => void) {
  const { out: { goes, stays } } = await stay.call(checkForget, { entries: selected.map(one => one.entry) });
  const reviewed = new Map(goes.map(one => [one.entry, one.revision]));
  for (const { entry, revision } of selected) {
    if (!reviewed.has(entry)) throw new Refusal("not-author", memoryRefusals["not-author"]);
    if (reviewed.get(entry) !== revision) throw new Refusal("changed", changed);
  }
  const steps = batches(goes);
  const apply = async () => {
    if (goes.some(one => stay.get(entries, one.entry)?.$.revision !== one.revision)) throw new Refusal("changed", changed);
    for (const step of steps) {
      const { act } = await stay.call(forgetEntries, { entries: step.entries }, { expect: step.expect });
      const text: Words = step.shared ? ["已忘掉 {n} 条共享记忆", "Forgot {n} shared memories"] : ["已忘掉 {n} 条记忆", "Forgot {n} memories"];
      done(fill(text, { n: step.entries.length }), act, step.shared ? limits : undefined);
    }
  };
  if (!stays.length && !goes.some(one => !one.chosen || one.more || one.shared)) {
    await apply();
    return;
  }
  const summaries = goes.filter(one => !one.chosen);
  return {
    title: goes.length === 1 ? ["忘掉这条记忆？", "Forget this memory?"] : fill(["忘掉这 {n} 条记忆？", "Forget these {n} memories?"], { n: goes.length }),
    says: goes.some(one => one.more)
      ? ["下列记忆和未展开的说明都会移除。可在操作后撤销。", "The following memories and their hidden details will be removed. You can undo this."]
      : ["下列记忆都会移除。可在操作后撤销。", "The following memories will be removed. You can undo this."],
    items: [...summaries, ...goes.filter(one => one.chosen)].map(one => withoutMarks(one.text)),
    also: [
      summaries.length === 1 ? sentence(["包括由它们总结出的 1 条记忆。", "Includes one summary based on your selection."], {})
        : summaries.length > 1 && sentence(fill(["包括由它们总结出的 {n} 条记忆。", "Includes {n} summaries based on your selection."], { n: summaries.length }), {}),
      steps.length > 1 && sentence(["先移除私密记忆，再移除共享记忆。两步可分别撤销。", "Private memories go first, then shared memories. Undo each step separately."], {}),
      !!stays.length && sentence(["另有 {n} 条属于其他成员，会保留。", "{n} memories belonging to other members will remain."], { n: asWritten(String(stays.length)) }),
      steps.some(step => step.shared) && sentence(limits, {}, "side"),
    ],
    act: { label: forgetLabel, onPress: apply },
  } satisfies ConfirmSpec;
}

export function memoryActions(stay: Stay, ui: Screens, publicSources: PublicSources, now: () => number) {
  const open = (item: MemoryKey, at?: string) => stay.call(openItem, { item, ...at && { at } });
  const current = ({ entry, revision }: Seen) => {
    const row = stay.get(entries, entry);
    if (!row || row.$.revision !== revision) throw new Refusal("changed", changed);
    return row;
  };
  const reverse = async (act: ActId, { event }: From) => {
    const { out } = await stay.call(undo, { act }, { press: ui.pressed(event) });
    if (!out.undone || out.kept.length) toast(ui.here, { text: ["之后有改动，未能全部撤销。", "Later changes prevented a full undo."], tone: "warn" });
  };
  const done = (text: Words, act?: ActId, detail?: Words) => {
    toast(ui.here, { text, detail, ...act && { key: `memory:${act}`, action: { label: ["撤销", "Undo"], onPress: from => reverse(act, from) } } });
  };
  const forget = async (selected: readonly Seen[], from: From) => {
    const review = await reviewForget(stay, selected, done);
    if (review) confirm(review)(from);
  };
  const move = async (seen: Seen, from: From) => {
    const { entry, revision } = seen;
    const { out } = await stay.call(getEntry, { entry });
    const row = current(seen), share = row.$.private;
    if (out.revision !== revision) throw new Refusal("changed", changed);
    const key = `memory-move-${digest(JSON.stringify([entry, revision, share]))}`;
    const sources = () => publicSources(stay, row.sources);
    const shown = share ? sources() : [];
    const hidden = share ? row.sources.length - shown.length : 0;
    const label: Words = share ? ["共享给团队", "Share with the team"] : ["收回", "Keep private"];
    confirm({
      title: label, tone: "main",
      says: share ? ["团队成员都能阅读和更正以下内容。", "Everyone on the team can read and correct the following."]
        : ["已有的阅读记录和副本无法收回。", "This cannot take back what others already read or copied."],
      also: [
        sentence(["{text}", "{text}"], { text: written(row.text, ui.host) }),
        !!out.details && sentence(["{details}", "{details}"], { details: asWritten(out.details) }),
        !!out.about.length && sentence(["归类：{names}", "About: {names}"], { names: asWritten(out.about.map(one => one.about === "person:me" ? stay.me : one.name).join(", ")) }),
        row.since && sentence(["从 {day} 起", "Since {day}"], { day: asWritten(row.since) }),
        row.until && sentence(["到 {day} 为止", "Until {day}"], { day: asWritten(row.until) }),
        row.always && sentence(["提问时一定带上", "Always included when relevant"], {}),
        hidden === 1 ? sentence(["1 个私密来源不会共享，也不显示引文。", "One private source will not be shared. Its quote is hidden."], {}, "side")
          : hidden > 1 && sentence(fill(["{n} 个私密来源不会共享，也不显示引文。", "{n} private sources will not be shared. Their quotes are hidden."], { n: hidden }), {}, "side"),
        ...shown.map(source => sentence(["来源：{title}（{at}）{quote}", "Source: {title} ({at}) {quote}"], { title: asWritten(source.title), at: asWritten(source.at), quote: asWritten(source.words ?? "") })),
      ],
      act: { label, onPress: async ({ event }) => {
        current(seen);
        if (share && JSON.stringify(shown) !== JSON.stringify(sources())) throw new Refusal("changed", changed);
        const options = { key, expect: revision, press: ui.pressed(event) };
        if (share) await stay.call(shareEntry, { entry, text: row.text, details: out.details, about: row.about }, options);
        else await stay.call(unshareEntry, { entry }, options);
        done(share ? ["已共享给团队", "Shared with the team"] : ["已收回", "Kept private"]);
      } },
    })(from);
  };
  const replace = (seen: Seen) => {
    const row = current(seen);
    openDialog(ui.here, ui.host.life, {
      key: `memory.replace:${row.key}`, title: ["情况变了", "It has changed"], start: { text: "", day: String(localDay(now())) },
      draw: ({ fields }) => [
        sentence(["之前：{text}", "Previously: {text}"], { text: written(row.text, ui.host) }),
        h(WritingField, { label: ["现在的情况", "What holds now"], value: fields.text, first: true }),
        h(DateField, { label: ["从哪天起", "Since"], value: fields.day, clearable: false }),
      ],
      save: {
        label: ["记下变化", "Record change"],
        refuse: ({ text, day }) => !text.trim() ? pair(memoryRefusals.empty) : !isDay(day) ? ["请选择开始日期", "Choose a start date"] : null,
        run: async ({ text, day }) => {
          const { act } = await stay.call(replaceEntry, { entry: row.key, text, since: day as Day }, { expect: seen.revision });
          done(["已记下变化", "Change recorded"], act);
        },
      },
    });
  };
  const merge = (selected: readonly Seen[]) => {
    const rows = selected.map(current), first = rows[0];
    if (!first || rows.length < 2 || rows.some(row => row.$.private !== first.$.private)) throw new Refusal("not-several", memoryRefusals["not-several"]);
    openDialog(ui.here, ui.host.life, {
      key: `memory.merge:${digest(JSON.stringify(selected))}`, title: ["合成一条记忆", "Merge memories"], start: { text: first.text },
      draw: ({ fields }) => [h(WritingField, { label: ["合并后的内容", "Merged text"], value: fields.text, first: true }), ...rows.map(row => sentence(["{text}", "{text}"], { text: written(row.text, ui.host) }, "side"))],
      save: { label: ["合并", "Merge"], run: async ({ text }) => {
        const { act } = await stay.call(mergeEntries, { entries: rows.map(row => row.key), text }, { expect: selected.map(row => row.revision) });
        done(["已合成一条记忆", "Memories merged"], act);
      } },
    });
  };
  const rename = (from: string, changed: (to: string) => void) => {
    openDialog(ui.here, ui.host.life, {
      key: `memory.rename:${digest(from)}`, title: ["重命名归类", "Rename subject"], start: { to: from },
      draw: ({ fields }) => h(TextField, { label: ["新名称", "New name"], value: fields.to, first: true }),
      save: { label: ["重命名", "Rename"], run: async ({ to }) => {
        const { act } = await stay.call(renameSubject, { from, to });
        changed(to);
        done(["已重命名", "Subject renamed"], act);
      } },
    });
  };
  const still = async (seen: Seen) => {
    const { act } = await stay.call(confirmEntries, { entries: [seen.entry] }, { expect: seen.revision });
    done(["已核对来源", "Sources checked"], act);
  };
  const tools = (row: Memory, needsLook: boolean): ToolbarAction[] => {
    const seen = entryOf(row), team = stay.workspace.kind === "team";
    const actions: ToolbarAction[] = [
      { id: "memory.replace", icon: "history", label: ["情况变了", "It has changed"], onPress: () => replace(seen) },
    ];
    if (needsLook) actions.push({ id: "memory.confirm", icon: "check", label: ["仍然成立", "Still true"], onPress: () => still(seen) });
    if (team && (row.$.private || row.$.made.by?.person === stay.me)) actions.push({
      id: "memory.move", icon: row.$.private ? "share-2" : "lock", label: row.$.private ? ["共享", "Share"] : ["收回", "Keep private"], onPress: from => move(seen, from),
    });
    if (team && row.$.private) actions.push({
      id: "memory.lend", icon: "messages-square", label: row.lent ? ["停止用于共享回答", "Stop using in shared answers"] : ["用于共享回答", "Use in shared answers"],
      onPress: from => {
        const run = async ({ event }: From) => {
          const { act } = await stay.call(lendEntries, { entries: [row.key], lent: !row.lent }, { expect: seen.revision, press: ui.pressed(event) });
          done(row.lent ? ["已停止用于共享回答", "No longer used in shared answers"] : ["可用于共享回答", "Allowed in shared answers"], act);
        };
        if (row.lent) return run(from);
        return confirm({ title: ["允许用于共享回答？", "Allow use in shared answers?"], says: ["记忆仍然私密，但他人能从回答中读到相关内容。", "The memory stays private, but others may read its contents in an answer."], items: [withoutMarks(row.text)], tone: "main", act: { label: ["允许", "Allow"], onPress: run } })(from);
      },
    });
    if (canForget(row, stay.me)) actions.push({ id: "memory.forget", icon: "trash-2", tone: "danger", label: forgetLabel, onPress: from => forget([seen], from) });
    return actions;
  };
  return { open, tools, forget, still, replace, merge, rename, reverse, done };
}
