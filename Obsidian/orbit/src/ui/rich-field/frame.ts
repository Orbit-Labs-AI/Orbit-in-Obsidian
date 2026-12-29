import type { FieldFrame, FieldFrameIds } from "./ports.ts";

function discoverFrameIds(parent: HTMLElement): Partial<FieldFrameIds> | undefined {
  if (typeof parent.closest !== "function") return undefined;
  const root = parent.closest(".orbit-field-frame");
  if (!root || typeof root.querySelector !== "function") return undefined;
  const labelEl = root.querySelector(".orbit-field-frame-label");
  const noteEl = root.querySelector(".orbit-field-frame-note");
  const lockedEl = root.querySelector(".orbit-field-frame-locked");
  const problemEl = root.querySelector(".orbit-field-frame-problem");
  const control = labelEl?.getAttribute("for") ?? undefined;
  const label = labelEl?.getAttribute("id") ?? undefined;
  const note = noteEl?.getAttribute("id") ?? undefined;
  const locked = lockedEl?.getAttribute("id") ?? undefined;
  const problem = problemEl?.getAttribute("id") ?? undefined;
  if (!control && !label && !note && !locked && !problem) return undefined;
  return {
    ...(control ? { control } : {}),
    ...(label ? { label } : {}),
    ...(note ? { note } : {}),
    ...(locked ? { locked } : {}),
    ...(problem ? { problem } : {}),
  };
}

export function resolveFrame(
  parent: HTMLElement,
  explicit?: FieldFrame,
  provider?: (parent: HTMLElement) => FieldFrame | undefined,
): FieldFrame | undefined {
  if (explicit) return explicit;
  const provided = provider?.(parent);
  if (provided) return provided;
  const ids = discoverFrameIds(parent);
  return ids ? { ids } : undefined;
}

let labelSequence = 0;

export function setAccessibleLabel(
  target: HTMLElement,
  label: string,
  holder?: HTMLElement | null,
): void {
  const host = holder ?? target.parentElement;
  const doc = target.ownerDocument;
  if (!host || !doc) return;
  const existing = target.getAttribute("aria-labelledby");
  let span: HTMLElement | null = null;
  if (existing && typeof host.querySelector === "function") {
    span = host.querySelector(`[id="${existing}"]`);
  }
  if (!span) {
    const id = `orbit-field-label-${++labelSequence}`;
    span = doc.createElement("span");
    span.className = "orbit";
    span.setAttribute("data-unseen", "");
    span.setAttribute("id", id);
    host.appendChild(span);
    target.setAttribute("aria-labelledby", id);
  }
  span.textContent = label;
}

export function bindFrameControl(
  textbox: HTMLElement,
  label: string,
  multiline: boolean,
  description: string | undefined,
  frame: FieldFrame | undefined,
  labelHost?: HTMLElement | null,
): void {
  const ids = frame?.ids;
  if (ids?.control) textbox.setAttribute("id", ids.control);
  textbox.setAttribute("role", "textbox");
  textbox.setAttribute("aria-multiline", String(multiline));
  if (ids?.label) textbox.setAttribute("aria-labelledby", ids.label);
  else setAccessibleLabel(textbox, label, labelHost);
  const described = [ids?.note, ids?.locked, ids?.problem].filter(Boolean).join(" ");
  if (described) textbox.setAttribute("aria-describedby", described);
  if (description) textbox.setAttribute("aria-description", description);
}

export function syncFrameError(
  textbox: HTMLElement | undefined,
  frame: FieldFrame | undefined,
  isError: boolean,
): void {
  if (!textbox) return;
  if (isError) {
    textbox.setAttribute("aria-invalid", "true");
    if (frame?.ids?.problem) textbox.setAttribute("aria-errormessage", frame.ids.problem);
  } else {
    textbox.removeAttribute?.("aria-invalid");
    textbox.removeAttribute?.("aria-errormessage");
  }
}

export function frameBarParent(fallback: HTMLElement, frame: FieldFrame | undefined): HTMLElement {
  return frame?.barParent ?? fallback;
}
