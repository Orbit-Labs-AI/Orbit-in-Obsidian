import type { BlockFrame, BlockPart, Finding, Repair, Shown } from "../../../contracts/component.ts";
import type { FieldsService } from "../../../contracts/editor.ts";
import { now, sentence as joinSentences } from "../../../shared/block/say.ts";
import { still } from "../../../shared/block/still.ts";
import { h, Native, type Child } from "../../../ui/index.ts";
import { drawBlockMenu } from "../menu.ts";
import { drawEmpty, drawSkipped } from "../wrong.ts";
import { drawButton, type OutcomeHandler } from "./button.ts";
import { drawForm, type FormSession } from "./form.ts";
import { drawList } from "./list.ts";
import { drawVote } from "./vote.ts";

export interface DrawOptions {
  readonly placeKey: string;
  readonly onOutcome?: OutcomeHandler;
  readonly fieldsService?: FieldsService | null;
  readonly formSession?: FormSession;
}

export function drawPart(part: BlockPart, shown: Shown, frame: BlockFrame, options: DrawOptions): Child {
  switch (part.part) {
    case "list": return drawList(part, frame, options.placeKey, options.onOutcome);
    case "vote": return drawVote(part, frame, options.placeKey, options.onOutcome);
    case "button": return drawButton(part, frame, options.placeKey, options.onOutcome);
    case "form": return drawForm(part, frame, options.placeKey, {
      ...(options.onOutcome ? { onOutcome: options.onOutcome } : {}),
      ...(options.fieldsService !== undefined ? { fieldsService: options.fieldsService } : {}),
      ...(options.formSession ? { formSession: options.formSession } : {}),
    });
    default: {
      const fallback = still({ ...shown, parts: [part], title: "", notes: [] }, frame.here) || shown.says;
      return fallback ? h(Native, {
        key: `fallback:${part.part}:${fallback}`,
        mount(root: HTMLElement) {
          const p = root.ownerDocument.createElement("p");
          p.className = "orbit orbit-block-below";
          p.textContent = fallback;
          root.replaceChildren(p);
        },
      }) : null;
    }
  }
}

export interface BlockViewProps {
  readonly shown: Shown;
  readonly frame: BlockFrame;
  readonly findings: readonly Finding[];
  readonly placeKey: string;
  readonly onRepair?: (repair: Repair, event: Event) => Promise<void>;
  readonly onToText?: (event: Event) => Promise<void>;
  readonly onOutcome?: OutcomeHandler;
  readonly fieldsService?: FieldsService | null;
  readonly formSession?: FormSession;
}

export function drawBlock({ shown, frame, findings, placeKey, onRepair, onToText, onOutcome, fieldsService, formSession }: BlockViewProps): Child {
  const titleNode = shown.title
    ? h(Native, {
      key: `title:${shown.title}`,
      mount(root: HTMLElement) {
        const p = root.ownerDocument.createElement("p");
        p.className = "orbit orbit-block-title";
        p.textContent = shown.title;
        root.replaceChildren(p);
      },
    })
    : null;

  const body: Child = shown.empty
    ? drawEmpty(shown.empty)
    : shown.parts.map((part, index) => drawPart(part, shown, frame, {
      placeKey: `${placeKey}:${index}`,
      ...(onOutcome ? { onOutcome } : {}),
      ...(fieldsService !== undefined ? { fieldsService } : {}),
      ...(formSession ? { formSession } : {}),
    }));

  const notes = shown.notes ?? [];
  const footText = notes.length ? joinSentences(notes.map(now), frame.here) : "";
  const footNode = footText
    ? h(Native, {
      key: `foot:${footText}`,
      mount(root: HTMLElement) {
        const p = root.ownerDocument.createElement("p");
        p.className = "orbit orbit-block-below";
        p.textContent = footText;
        root.replaceChildren(p);
      },
    })
    : null;

  const menuNode = !frame.here.archived && onToText ? drawBlockMenu({ here: frame.here, placeKey, onToText }) : null;
  const skippedNode = drawSkipped(findings, frame.here, placeKey, onRepair);
  return [titleNode, body, footNode, menuNode, skippedNode];
}
