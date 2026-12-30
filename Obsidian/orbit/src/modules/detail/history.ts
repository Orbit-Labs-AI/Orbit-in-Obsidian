import { listChanges, type Seen } from "../../contracts/detail.ts";
import type { KeyText } from "../../contracts/identity.ts";
import type { Draw } from "../../kernel/index.ts";
import { AlertBar, asWritten, Button, FailedState, h, LoadingState, mount, Native, ProofMark, sentence, state, type Child, type From, type Life, type Words } from "../../ui/index.ts";
import type { Entry } from "./changes.ts";
import { momentOf, type PageView } from "./view.ts";

type Field = Entry["fields"][number];

const events = {
  created: ["{who}在{when}新建了这一条。", "{when}: {who} created this."],
  changed: ["{who}在{when}修改了这一条。", "{when}: {who} edited this."],
  deleted: ["{who}在{when}删除了这一条。", "{when}: {who} deleted this."],
  restored: ["{who}在{when}恢复了这一条。", "{when}: {who} restored this."],
} as const;

function heading(view: PageView, entry: Entry): Child {
  const { source, at } = entry, stamp = view.page.stampForAct(entry.act), proof = stamp ? view.proofOfStamp(stamp) : null;
  const proven = !proof || proof.state === "proven", by = proven ? entry.by : null;
  const mark = proof ? h(ProofMark, { key: "proof", proof, mode: "badge", onInspect: (key: KeyText) => view.inspectDevice(key) }) : null;
  const withMark = (line: Child): Child => mark ? [line, mark] : line;
  if (source === "import") {
    if (!by && !at) return withMark(sentence(["从旧版导入，没有原作者和时间的记录。", "Imported from an earlier version. The original author and time are unknown."], {}, "side"));
    if (!by) return withMark(sentence(["从旧版导入，原记录时间为{when}。", "Imported from an earlier version, dated {when}."], { when: momentOf(at!) }, "side"));
    const written: Words = stamp ? view.authorName(stamp) : view.authorName(by);
    if (!at) return withMark(sentence(["从旧版导入，原作者是{who}。", "Imported from an earlier version, written by {who}."], { who: written }, "side"));
    return withMark(sentence(["从旧版导入，{who}写于{when}。", "Imported from an earlier version, written by {who} at {when}."], { who: written, when: momentOf(at) }, "side"));
  }
  const who: Words = stamp && proven ? view.authorName(stamp) : by ? view.authorName(by)
    : view.workspace !== "solo" ? ["未知作者", "Unknown author"]
    : source === "here" ? ["这台设备", "This device"] : ["你的另一台设备", "Your other device"];
  return withMark(sentence(events[entry.what], { who, when: at ? momentOf(at) : ["时间不详", "an unknown time"] }, "side"));
}

function fieldLine(view: PageView, one: Field, item: Seen, made: boolean): Child {
  const { field, from, to, known } = one, { page } = view, definition = page.data.fields[field];
  const name = asWritten(one.name);
  const read = (value: Field["from"]): Words => typeof value === "boolean" ? value ? ["是", "Yes"] : ["否", "No"]
    : view.version({ path: field, field }, { value, wrote: null });
  const many = definition?.type.merges === "each";
  const take = !made && known && definition?.write && page.may(field) && (from !== null || definition.type.maybe)
    && (definition.in !== "text" || page.text(field)?.revision === item.revision)
    && JSON.stringify(from) !== JSON.stringify(to) && h(Button, {
      label: ["采用这个值", "Take this value"], tone: "quiet",
      onPress: ({ event }: From) => page.change(field, many ? { add: from, remove: to } : from, event, item),
    });
  if (made || !known) return sentence(["{name}：{now}", "{name}: {now}"], { name, now: read(to) });
  if (!take) return sentence(["{name}从“{was}”改为“{now}”。", "{name} changed from “{was}” to “{now}”."], { name, was: read(from), now: read(to) });
  return sentence(["{name}改为“{now}”，原来是“{was}”。{take}", "{name} changed to “{now}”. It was “{was}”. {take}"], {
    name, was: read(from), now: read(to), take,
  });
}

export const drawHistory: Draw = (screen, stay) => {
  const view = screen.input as PageView, { page, historyAt } = view;
  mount(screen, stay, ({ life }) => {
    const rows = state<readonly Entry[]>([]), more = state<string | null>(null), partial = state(false);
    const busy = state(false), failed = state(false);
    const retry = state(0);
    let turn = 0;
    life.effect(() => {
      const focus = historyAt.value;
      retry.value;
      rows.value = [];
      more.value = null;
      partial.value = failed.value = false;
      busy.value = true;
      const stop = stay.answer(listChanges, { item: page.key, ...focus && { act: focus.act } }, out => {
        turn++;
        rows.value = out.changes;
        more.value = out.more;
        partial.value = out.partial;
        busy.value = failed.value = false;
        if (focus) screen.el.scrollIntoView({ block: "center" });
      }, () => {
        turn++;
        rows.value = [];
        more.value = null;
        failed.value = true;
        busy.value = false;
      });
      return () => { turn++; stop(); };
    });
    life.own(stay.rights(() => { rows.value = []; more.value = null; turn++; }));
    const next = async () => {
      const after = more.peek();
      if (!after) { retry.value++; return; }
      if (busy.peek()) return;
      const current = ++turn;
      busy.value = true;
      failed.value = false;
      try {
        const { out } = await stay.call(listChanges, { item: page.key, after });
        if (current !== turn || screen.signal.aborted) return;
        rows.value = [...rows.peek(), ...out.changes];
        more.value = out.more;
        partial.value ||= out.partial;
      } catch {
        if (current === turn && !screen.signal.aborted) failed.value = true;
      } finally {
        if (current === turn && !screen.signal.aborted) busy.value = false;
      }
    };
    return () => {
      const now = page.now.value;
      if (!now || !("item" in now)) return null;
      return [
        ...rows.value.flatMap(entry => [
          heading(view, entry),
          entry.reason && sentence(["{words}", "{words}"], { words: asWritten(entry.reason) }),
          ...entry.fields.map(field => fieldLine(view, field, now.item, entry.what === "created")),
        ]),
        partial.value && h(AlertBar, { text: ["部分历史还没有到这台设备。", "Some history has not reached this device."] }),
        busy.value ? h(LoadingState, { kind: "inline" }) : failed.value
          ? h(FailedState, { density: "inline", cause: ["未能读取历史。", "Could not read the history."], retry: { label: ["重试", "Try again"], onPress: next } })
          : !rows.value.length && !partial.value && sentence(["暂无可查看的修改。", "No changes are available."], {}),
        historyAt.value && h(Button, { label: ["全部修改", "All changes"], onPress: () => { historyAt.value = null; } }),
        more.value && !failed.value && !busy.value && [
          h(Button, { label: ["更早的修改", "Earlier changes"], onPress: next }),
          h(Native, { key: more.value, mount: (element: HTMLElement, part: Life) => {
            part.seen(element, visible => { if (visible && more.peek() && !busy.peek()) void next(); });
          } }),
        ],
      ];
    };
  });
};
