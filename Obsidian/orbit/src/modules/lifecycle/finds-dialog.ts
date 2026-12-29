import type { Signal } from "@preact/signals";
import { finds, listFinds, retryMove, settle, type Find } from "../../contracts/lifecycle.ts";
import type { Of, Screen, Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, EmptyState, FilterChip, h, list, mount, state, toast, type Child, type Words,
} from "../../ui/index.ts";

type FindsOut = Of<typeof listFinds.output>;
type LooseRow = FindsOut["loose"][number];
type FileIssue = FindsOut["files"][number];

const allLabel: Words = ["全部", "All"];

export async function showFinds(screen: Screen, stay: Stay) {
  const initialOf = (screen.input as { readonly of?: Find } | undefined)?.of;
  const active = state<Find | undefined>(initialOf);
  const data = state<FindsOut | null>(null);
  const flagOf = (of: Find | undefined): Signal<boolean> => ({
    get value() { return active.value === of; },
    set value(on: boolean) { if (on) active.value = of; else if (active.peek() === of) active.value = undefined; },
    peek: () => active.peek() === of,
  }) as unknown as Signal<boolean>;
  const allFlag = flagOf(undefined);
  const flags = new Map<Find, Signal<boolean>>((Object.keys(finds) as Find[]).map(of => [of, flagOf(of)]));

  const load = async (of: Find | undefined) => {
    const { out } = await stay.call(listFinds, of ? { of } : {});
    if (!screen.signal.aborted) data.value = out;
  };
  const reload = () => load(active.peek());
  await reload();
  if (screen.signal.aborted) return;

  mount(screen, stay, ui => {
    let first = true;
    ui.life.effect(() => {
      const chosen = active.value;
      if (first) { first = false; return; }
      void load(chosen);
    });
    return () => {
    const current = data.value;
    if (!current) return [];
    const totalCount = current.counts.reduce((sum, item) => sum + item.count, 0);

    const actLoose = async (row: LooseRow, choice: "archive" | "delete" | "keep", event: Event) => {
      try {
        await stay.call(settle, { stamp: current.stamp, items: [{ id: row.id, choice }] }, {
          expect: current.expect,
          press: screen.pressed(event),
        });
        await reload();
      } catch {
        toast(ui.ground, { text: ["处理失败，请刷新后重试。", "Could not update this item. Reload and try again."], tone: "crit" });
      }
    };

    const actRetry = async (issue: FileIssue, event: Event) => {
      if (!issue.ticket) return;
      try {
        await stay.call(retryMove, { ticket: issue.ticket }, { press: screen.pressed(event) });
        await reload();
      } catch {
        toast(ui.ground, { text: ["重试失败，请稍后再试。", "Could not retry this move. Try again later."], tone: "crit" });
      }
    };

    const children: Child[] = [];
    if (current.waits) {
      children.push(h(AlertBar, { tone: "ink", text: [current.waits.zh, current.waits.en] }));
    }
    children.push(h(FilterChip, {
      label: allLabel,
      count: totalCount,
      on: allFlag,
    }));
    for (const c of current.counts) {
      if (!c.count) continue;
      children.push(h(FilterChip, {
        label: [finds[c.of].zh, finds[c.of].en],
        count: c.count,
        on: flags.get(c.of)!,
      }));
    }
    if (current.loose.length === 0 && current.files.length === 0) {
      children.push(h(EmptyState, {
        reason: ["目前没有需要处理的条目或文件。", "Nothing needs attention right now."],
      }));
    }
    if (current.loose.length > 0) {
      children.push(list<LooseRow>({
        label: ["失去笔记的条目", "Items without their note"],
        place: "lifecycle.finds.loose",
        rows: current.loose,
        id: row => row.id,
        name: row => row.title.en || row.title.zh,
        title: row => [row.title.zh, row.title.en],
        facts: [
          {
            id: "note",
            name: ["笔记", "Note"],
            width: 200,
            draw: row => row.files.map(f => f.path ?? f.file).join(", "),
          },
        ],
        empty: ["没有失去笔记的条目。", "No items without their note."],
        actions: row => [
          ...(row.choices.includes("archive") ? [{
            id: "archive",
            label: ["归档", "Archive"] as Words,
            icon: "archive",
            onPress: (from: { readonly event: Event }) => actLoose(row, "archive", from.event),
          }] : []),
          ...(row.choices.includes("delete") ? [{
            id: "delete",
            label: ["删除", "Delete"] as Words,
            icon: "trash-2",
            tone: "danger" as const,
            onPress: (from: { readonly event: Event }) => actLoose(row, "delete", from.event),
          }] : []),
          ...(row.choices.includes("keep") ? [{
            id: "keep",
            label: ["保留", "Keep"] as Words,
            icon: "check",
            onPress: (from: { readonly event: Event }) => actLoose(row, "keep", from.event),
          }] : []),
        ],
      }));
    }
    if (current.files.length > 0) {
      children.push(list<FileIssue>({
        label: ["需要处理的文件", "Files needing attention"],
        place: "lifecycle.finds.files",
        rows: current.files,
        id: row => `${row.of}:${row.path}:${row.ticket ?? ""}`,
        name: row => row.path,
        facts: [
          {
            id: "why",
            name: ["状态", "Status"],
            width: 220,
            draw: row => row.why ? [row.why.zh, row.why.en] : [finds[row.of].zh, finds[row.of].en],
          },
        ],
        empty: ["没有需要处理的文件。", "No files needing attention."],
        actions: row => row.of === "stopped" && row.ticket
          ? [{
              id: "retry",
              label: ["重试", "Try again"] as Words,
              icon: "rotate-ccw",
              onPress: (from: { readonly event: Event }) => actRetry(row, from.event),
            }]
          : [],
      }));
    }
    children.push(h(ActionRow, {
      label: ["关闭", "Close"],
      end: h(Button, { label: ["关闭", "Close"], onPress: () => screen.close() }),
    }));
    return children;
    };
  });
}
