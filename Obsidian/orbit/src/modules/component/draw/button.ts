import type { BlockFrame, ButtonPart } from "../../../contracts/component.ts";
import { ActionRow, Button, h, Native, type Child, type From, type Life, type Words } from "../../../ui/index.ts";

export type OutcomeHandler = (says: string, undo?: (event: unknown) => Promise<unknown>) => void;

const asPair = (text: string): Words => [text, text];
let buttonSaysSeq = 0;

export function wireActionDescribedBy(row: Element | null, prefix: string): void {
  if (!row) return;
  const btn = row.querySelector<HTMLElement>(".orbit-button");
  const says = row.querySelector<HTMLElement>(".orbit-block-says");
  if (!btn || !says?.id) return;
  const existing = (btn.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(id => Boolean(id) && !id.startsWith(prefix));
  existing.push(says.id);
  btn.setAttribute("aria-describedby", existing.join(" "));
}

export function drawButton(
  part: ButtonPart,
  frame: BlockFrame,
  placeKey: string,
  onOutcome?: OutcomeHandler,
): Child {
  const ready = frame.ready(part.act);
  const saysText = ready.blocked ?? (ready.says || part.says);
  const labelWords = asPair(part.label);
  const blockedWords = ready.blocked ? asPair(ready.blocked) : undefined;

  return h(ActionRow, { key: `button:${placeKey}`, label: labelWords }, [
    h(Button, {
      key: "go",
      tone: "main",
      label: labelWords,
      ...(blockedWords ? { blocked: blockedWords } : {}),
      onPress: async (from: From) => {
        const row = from.at.closest(".orbit-action-row");
        const sync = () => {
          wireActionDescribedBy(row, "orbit-block-btn-says-");
          void Promise.resolve().then(() => wireActionDescribedBy(row, "orbit-block-btn-says-"));
        };
        sync();
        try {
          const outcome = await frame.run(ready, from.event);
          onOutcome?.(outcome.says, outcome.done ? outcome.undo : undefined);
        } finally {
          sync();
        }
      },
    }),
    h(Native, {
      key: `button-says:${placeKey}:${saysText}:${blockedWords ? 1 : 0}`,
      mount(root: HTMLElement, life: Life) {
        const doc = root.ownerDocument;
        root.className = "orbit orbit-block-says-slot";
        const p = doc.createElement("p");
        p.id = `orbit-block-btn-says-${++buttonSaysSeq}`;
        p.className = "orbit orbit-block-says";
        p.textContent = saysText;
        root.replaceChildren(p);

        const row = root.closest(".orbit-action-row");
        if (row) {
          row.setAttribute("data-orbit-button", "");
          life.own(() => { if (!row.querySelector(".orbit-block-says")) row.removeAttribute("data-orbit-button"); });
        }
        const wire = () => wireActionDescribedBy(row, "orbit-block-btn-says-");
        wire();
        life.frame(wire);
        if (row) life.on(row, "focusin", wire);
      },
    }),
  ]);
}
