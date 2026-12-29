import type { Finding, Here, Repair } from "../../contracts/component.ts";
import { Refusal, switchModule, type Screen, type Stay } from "../../kernel/index.ts";
import { say } from "../../shared/block/say.ts";
import { words as bilingual } from "../../shared/block/words.ts";
import { ActionRow, Button, Disclosure, EmptyState, FailedState, h, LoadingState, Native, sentence, type Child, type From, type Life, type Words } from "../../ui/index.ts";
import type { OffKind } from "./world.ts";

const pair = (zh: string, en: string): Words => [zh, en];
const asPair = (text: string): Words => [text, text];

export interface WrongProps {
  readonly source: string;
  readonly findings: readonly Finding[];
  readonly here: Here;
  readonly onRepair?: (repair: Repair, event: Event) => Promise<void>;
}

function repairLabel(repair: Repair, here: Here): string {
  if (repair.lines.length === 1) {
    const one = repair.lines[0]!;
    if (one.to === null) return say(here, "Remove this line", "删掉这一行");
    if (!one.to.includes("\n")) return say(here, `Use “${one.to}”`, `改成“${one.to}”`);
  }
  return say(here, "Apply fix", "应用建议修改");
}

function renderLine(doc: Document, raw: string, spot: Finding | undefined): HTMLElement {
  const code = doc.createElement("code");
  if (!spot || spot.to <= spot.from || spot.from < 0 || spot.from >= raw.length) {
    code.textContent = raw || " ";
    return code;
  }
  const from = Math.max(0, Math.min(spot.from, raw.length));
  const to = Math.max(from, Math.min(spot.to, raw.length));
  if (from > 0) code.append(doc.createTextNode(raw.slice(0, from)));
  const mark = doc.createElement("em");
  mark.textContent = raw.slice(from, to);
  code.append(mark);
  if (to < raw.length) code.append(doc.createTextNode(raw.slice(to)));
  return code;
}

export function drawWrong({ source, findings, here, onRepair }: WrongProps): Child {
  const wrong = findings.filter(one => one.level === "wrong");
  const lineNumbers = [...new Set(wrong.map(one => one.line).filter(n => n > 0))];
  const heading = lineNumbers.length
    ? say(here, `Not rendered yet: line ${lineNumbers.join(", ")} needs a change.`, `暂未显示：第 ${lineNumbers.join("、")} 行需要修改。`)
    : say(here, "Not rendered yet: this block needs a change.", "暂未显示：这个块需要修改。");

  const byLine = new Map<number, Finding[]>();
  for (const item of findings) {
    const bucket = byLine.get(item.line) ?? [];
    bucket.push(item);
    byLine.set(item.line, bucket);
  }

  return h(Native, {
    key: `wrong:${source}:${findings.map(f => `${f.line}:${f.code}:${f.level}`).join(",")}:${here.language}:${onRepair ? 1 : 0}`,
    mount(root: HTMLElement, life: Life) {
      const doc = root.ownerDocument;
      const section = doc.createElement("section");
      section.className = "orbit orbit-block-wrong";
      section.setAttribute("role", "group");

      const summary = doc.createElement("p");
      summary.className = "orbit orbit-block-summary";
      summary.textContent = heading;
      section.append(summary);

      const list = doc.createElement("ol");
      list.className = "orbit orbit-block-lines";
      const lines = source.split(/\r\n?|\n/);
      lines.forEach((raw, index) => {
        const lineNo = index + 1;
        const notes = byLine.get(lineNo) ?? [];
        const primaryWrong = notes.find(one => one.level === "wrong");
        const li = doc.createElement("li");
        li.className = primaryWrong ? "orbit orbit-block-line is-wrong" : "orbit orbit-block-line";
        li.append(renderLine(doc, raw, primaryWrong ?? notes[0]));
        for (const item of notes) {
          const why = doc.createElement("div");
          why.className = "orbit orbit-block-why";
          const msg = doc.createElement("span");
          msg.className = "orbit orbit-block-why-text";
          msg.textContent = item.says[here.language];
          why.append(msg);
          if (item.repair && onRepair) {
            const btn = doc.createElement("button");
            btn.type = "button";
            btn.className = "orbit orbit-block-fix";
            btn.textContent = repairLabel(item.repair, here);
            const repair = item.repair;
            life.on(btn, "click", event => {
              btn.disabled = true;
              void onRepair(repair, event).finally(() => { btn.disabled = false; });
            });
            why.append(btn);
          }
          li.append(why);
        }
        list.append(li);
      });
      const topNotes = byLine.get(0) ?? [];
      for (const item of topNotes) {
        const why = doc.createElement("p");
        why.className = "orbit orbit-block-why-text";
        why.textContent = item.says[here.language];
        section.append(why);
      }
      section.append(list);
      root.replaceChildren(section);
    },
  });
}

export function drawSkipped(
  findings: readonly Finding[],
  here: Here,
  placeKey: string,
  onRepair?: (repair: Repair, event: Event) => Promise<void>,
): Child {
  const skipped = findings.filter(one => one.level === "skipped");
  if (!skipped.length) return null;
  const title: Words = skipped.length === 1
    ? pair(`已忽略第 ${skipped[0]!.line} 行`, `Line ${skipped[0]!.line} skipped`)
    : pair(`已忽略 ${skipped.length} 行`, `${skipped.length} lines skipped`);
  const draw = () => h(Native, {
    key: `skipped-body:${skipped.map(s => `${s.line}:${s.code}`).join(",")}:${here.language}`,
    mount(root: HTMLElement, life: Life) {
      const doc = root.ownerDocument;
      const box = doc.createElement("div");
      box.className = "orbit orbit-block-skipped";
      for (const item of skipped) {
        const row = doc.createElement("div");
        row.className = "orbit orbit-block-why";
        const msg = doc.createElement("span");
        msg.className = "orbit orbit-block-why-text";
        msg.textContent = say(here, `Line ${item.line}: ${item.says.en}`, `第 ${item.line} 行：${item.says.zh}`);
        row.append(msg);
        if (item.repair && onRepair) {
          const btn = doc.createElement("button");
          btn.type = "button";
          btn.className = "orbit orbit-block-fix";
          btn.textContent = repairLabel(item.repair, here);
          const repair = item.repair;
          life.on(btn, "click", event => {
            btn.disabled = true;
            void onRepair(repair, event).finally(() => { btn.disabled = false; });
          });
          row.append(btn);
        }
        box.append(row);
      }
      root.replaceChildren(box);
    },
  });
  return h(Disclosure, {
    key: `skipped:${placeKey}`, label: title, place: `component:skipped:${placeKey}`,
    folds: [{ id: "skipped", says: title, draw }],
  });
}

export function drawOffModule(off: OffKind, stay: Stay, screen: Screen): Child {
  const modName = off.module.of.name ?? off.module.of.words ?? bilingual(off.module.of.id, off.module.of.id);
  const reason: Words = pair(
    `“${off.kind.words.zh}”当前不可用（模块“${modName.zh}”未启用）。`,
    `“${off.kind.words.en}” is unavailable because module “${modName.en}” is disabled.`,
  );
  const canSwitch = stay.may(switchModule, { module: off.module.of.id, on: true, for: "device" }).yes;
  return h(ActionRow, { key: `off:${off.module.of.id}`, label: reason }, [
    sentence(reason, {}, "side"),
    canSwitch ? h(Button, {
      key: "switch",
      tone: "quiet",
      label: pair(`开启“${modName.zh}”`, `Switch on ${modName.en}`),
      onPress: (from: From) => stay.call(switchModule, { module: off.module.of.id, on: true, for: "device" }, { press: screen.pressed(from.event) }),
    }) : null,
    h(Native, {
      key: `off-mark:${off.module.of.id}`,
      mount(root: HTMLElement, life: Life) {
        root.hidden = true;
        root.setAttribute("data-orbit-off-mark", "");
        const row = root.closest(".orbit-action-row");
        if (row) {
          row.setAttribute("data-orbit-off", "");
          life.own(() => { if (!row.querySelector("[data-orbit-off-mark]")) row.removeAttribute("data-orbit-off"); });
        }
      },
    }),
  ]);
}

export function drawFailed(error: unknown, here: Here, onRetry?: () => void): Child {
  const cause: Words = error instanceof Refusal
    ? pair(error.says.zh, error.says.en)
    : pair("这一块没能画出来。", "This block could not be drawn.");
  const detail = error instanceof Error ? error.message : String(error);
  return h(FailedState, {
    cause,
    tone: error instanceof Refusal ? "warn" : "crit",
    density: "inline",
    ...(onRetry ? { retry: { label: pair("再试一次", "Try again"), onPress: () => onRetry() } } : {}),
    details: { raw: detail, module: "component", ...(error instanceof Refusal ? { code: error.code } : {}) },
  });
}

export function drawEmpty(message: string): Child {
  return h(EmptyState, { kind: "empty", density: "inline", reason: asPair(message) });
}

export function drawLoading(): Child {
  return h(LoadingState, { kind: "inline", deadline: 0, count: 3 });
}
