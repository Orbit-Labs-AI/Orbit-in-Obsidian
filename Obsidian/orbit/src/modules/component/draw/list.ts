import type { BlockFrame, ListPart, ListRow, ReadyAct } from "../../../contracts/component.ts";
import { now, say } from "../../../shared/block/say.ts";
import { Button, h, list, Native, type Child, type Fact, type From, type Group, type Life, type Words } from "../../../ui/index.ts";

interface RowEntry {
  readonly key: string;
  readonly groupId: string | null;
  readonly parentKey: string | null;
  readonly row: ListRow;
}

function flattenRows(part: ListPart): { readonly entries: readonly RowEntry[]; readonly groups: readonly Group[] } {
  const entries: RowEntry[] = [];
  const groups: Group[] = [];
  const named = part.groups.some(group => group.name !== null);
  part.groups.forEach((group, groupIndex) => {
    const groupId = named ? `g:${groupIndex}:${group.name ?? ""}` : null;
    if (named) {
      const label = group.name ?? "";
      groups.push({ id: groupId!, name: [label, label], adds: false });
    }
    const stack: string[] = [];
    const used = new Set<string>();
    for (const row of group.rows) {
      let key = `${groupId ?? ""}:${row.id}`;
      for (let n = 2; used.has(key); n += 1) key = `${groupId ?? ""}:${row.id}#${n}`;
      used.add(key);
      const level = Math.max(0, row.level);
      const parentKey = level > 0 ? stack[level - 1] ?? null : null;
      stack[level] = key;
      stack.length = level + 1;
      entries.push({ key, groupId, parentKey, row });
    }
  });
  return { entries, groups };
}

function checkSvg(doc: Document): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = doc.createElementNS(ns, "path");
  path.setAttribute("d", "M5 12.5L9.5 17L19 7.5");
  svg.append(path);
  return svg;
}

let tickCounter = 0;

function drawSign(row: ListRow, frame: BlockFrame, onOutcome?: (says: string, undo?: (event: unknown) => Promise<unknown>) => void): Child {
  if (row.context) return null;
  if (!row.tick && !row.state) return null;
  const done = row.state === "done";
  const ready: ReadyAct | null = row.tick ? frame.ready(row.tick) : null;
  const blocked = ready?.blocked;
  const tickKey = `${row.id}:${done ? 1 : 0}:${ready ? (blocked ?? "ok") : "still"}`;
  return h(Native, {
    key: tickKey,
    mount(root: HTMLElement, life: Life) {
      const doc = root.ownerDocument;
      if (!ready) {
        const mark = doc.createElement("span");
        mark.className = "orbit orbit-component-tick";
        mark.setAttribute("data-still", "");
        if (done) mark.setAttribute("data-done", "");
        mark.title = row.status;
        if (done) mark.append(checkSvg(doc));
        root.replaceChildren(mark);
        return;
      }
      const labelId = `orbit-block-tick-${++tickCounter}`;
      const hidden = doc.createElement("span");
      hidden.id = labelId;
      hidden.className = "orbit";
      hidden.setAttribute("data-unseen", "");
      hidden.textContent = row.text;

      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "orbit orbit-component-tick";
      btn.setAttribute("role", "checkbox");
      btn.setAttribute("aria-checked", String(done));
      btn.setAttribute("aria-labelledby", labelId);
      if (done) btn.setAttribute("data-done", "");
      if (blocked) {
        btn.setAttribute("aria-disabled", "true");
        btn.setAttribute("data-blocked", "");
        btn.title = blocked;
      }
      if (done) btn.append(checkSvg(doc));

      let busy = false;
      life.on(btn, "click", event => {
        event.stopPropagation();
        if (blocked) { onOutcome?.(blocked); return; }
        if (busy) return;
        busy = true;
        btn.setAttribute("aria-busy", "true");
        void frame.run(ready, event).then(outcome => {
          if (outcome.done) onOutcome?.(outcome.says, outcome.undo);
          else onOutcome?.(outcome.says);
        }).finally(() => {
          busy = false;
          btn.removeAttribute("aria-busy");
        });
      });

      root.replaceChildren(hidden, btn);
    },
  });
}

function drawFactValue(text: string, tone?: "late" | "blocked"): Child | string {
  if (!text) return "";
  if (!tone) return text;
  return h(Native, {
    key: `fact:${tone}:${text}`,
    mount(root: HTMLElement) {
      const span = root.ownerDocument.createElement("span");
      span.className = "orbit orbit-component-fact";
      span.setAttribute("data-tone", tone);
      span.textContent = text;
      root.replaceChildren(span);
    },
  });
}

export function drawList(
  part: ListPart,
  frame: BlockFrame,
  placeKey: string,
  onOutcome?: (says: string, undo?: (event: unknown) => Promise<unknown>) => void,
): Child {
  const { entries, groups } = flattenRows(part);
  const facts: readonly Fact<RowEntry>[] = part.facts.map((name, index) => ({
    id: `f:${index}`,
    name: [name || String(index + 1), name || String(index + 1)],
    width: 112,
    end: index === part.facts.length - 1,
    draw: entry => {
      if (entry.row.context) return null;
      const cell = entry.row.facts[index];
      if (!cell) return null;
      return drawFactValue(now(cell.text), cell.tone);
    },
  }));

  const hasGroups = groups.length > 0;
  const hasSign = entries.some(e => !e.row.context && (e.row.tick || e.row.state));
  const hasOpen = entries.some(e => Boolean(e.row.open));
  const head = part.head || say(frame.here, "List", "列表");
  const emptyWords: Words = [say(frame.here, "Nothing to show.", "没有内容。"), say(frame.here, "Nothing to show.", "没有内容。")];

  const listNode = list<RowEntry>({
    label: [head, head],
    place: `component:list:${placeKey}`,
    rows: entries,
    id: entry => entry.key,
    name: entry => entry.row.text,
    title: entry => entry.row.context
      ? h(Native, {
        key: `ctx:${entry.key}:${entry.row.text}`,
        mount(root: HTMLElement) {
          const span = root.ownerDocument.createElement("span");
          span.className = "orbit orbit-component-context";
          span.textContent = entry.row.text;
          root.replaceChildren(span);
        },
      })
      : entry.row.text,
    ...(hasSign ? { sign: entry => drawSign(entry.row, frame, onOutcome) } : {}),
    facts,
    parent: entry => entry.parentKey,
    ...(hasGroups ? { groups, group: entry => entry.groupId } : {}),
    done: entry => !entry.row.context && entry.row.state === "done",
    ...(hasOpen ? {
      onOpen: entry => {
        if (entry.row.open) frame.go(entry.row.open, undefined as unknown as Event);
      },
    } : {}),
    empty: emptyWords,
  });

  if (!part.more) return listNode;
  const more = part.more;
  const isBoard = more.act.does.startsWith("board.");
  const moreLabel: Words = isBoard
    ? [`还有 ${more.count} 项，前往看板查看`, `${more.count} more on the board`]
    : [`还有 ${more.count} 项，查看全部`, `${more.count} more — view all`];
  return [
    listNode,
    h(Button, {
      key: "more",
      tone: "quiet",
      icon: "arrow-right",
      label: moreLabel,
      onPress: ({ event }: From) => frame.go(more.act, event),
    }),
  ];
}
