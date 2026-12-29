import type { Life } from "../../../../src/ui/index.ts";
import type { Base, ComposerOptions, FieldOptions, Sent, TextOptions } from "../../../../src/ui/rich-field/types.ts";

const drafts = new Map<string, string>();
export const kept = drafts;
export const room = { full: false };

function area(parent: HTMLElement, { shape = "short", text = "", label, hint = "", onInput, onSubmit }: FieldOptions) {
  const el = parent.ownerDocument.createElement("textarea");
  Object.assign(el, { className: "standin-field", value: text, placeholder: hint, rows: 1 });
  el.dataset["shape"] = shape;
  el.setAttribute("aria-label", label);
  el.addEventListener("input", () => onInput?.());
  el.addEventListener("keydown", event => { if (event.key === "Enter" && (shape === "line" || event.metaKey || event.ctrlKey) && !event.isComposing) { event.preventDefault(); onSubmit?.(); } });
  parent.append(el);
  return { el, get text() { return el.value; }, set text(value: string) { el.value = value; }, get empty() { return !el.value; }, focus() { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } };
}

export const standIn = (life: Life) => ({
  field: (parent: HTMLElement, options: FieldOptions) => { const made = area(parent, options); life.own(() => made.el.remove()); return made; },
  show(parent: HTMLElement, { text }: { readonly text: string }) { const el = parent.ownerDocument.createElement("div"); el.className = "standin-text"; el.textContent = text; parent.append(el); },
  text(parent: HTMLElement, { shape = "short", label, hint = "", draft, base: first, send }: TextOptions) {
    const el = parent.ownerDocument.createElement("div"), key = draft.join("/");
    let base: Base = first, field: ReturnType<typeof area> | null = null;
    const draw = () => { el.textContent = base.text || hint; el.toggleAttribute("data-empty", !base.text); };
    const save = async () => {
      const own = field;
      if (!own || room.full) return;
      field = null;
      const typed = own.text;
      own.el.remove();
      el.hidden = false;
      if (typed === base.text) { drafts.delete(key); return; }
      const from = base, sent: Sent | void = await send(typed, { key: "k", picks: [], lapsed: [], base: from, action: "save", question: "none" });
      if (sent && "done" in sent) { drafts.delete(key); if (sent.base) base = sent.base; } else drafts.set(key, typed);
      draw();
    };
    const edit = () => {
      if (field) return field;
      el.hidden = true;
      field = area(parent, { shape, label, text: drafts.get(key) ?? base.text, onInput: () => drafts.set(key, field!.text), onSubmit: () => void save() });
      field.el.addEventListener("blur", () => void save());
      field.focus();
      return field;
    };
    Object.assign(el, { className: "standin-text", tabIndex: 0 });
    el.dataset["shape"] = shape;
    el.setAttribute("role", "group");
    el.setAttribute("aria-label", label);
    el.addEventListener("click", edit);
    el.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); edit(); } });
    parent.append(el);
    draw();
    life.own(() => { void save(); el.remove(); });
    return { el, get field() { return field; }, edit, changed(next: Base) { if (!field) { base = next; draw(); } }, async settle() { if (room.full && field) return "only here"; await save(); return "saved"; } };
  },
  composer(parent: HTMLElement, { sendLabel = "Send", sendEmpty, onCancel, send, draft, ...options }: ComposerOptions) {
    const key = draft.join("/"), field = area(parent, { label: options.label, ...(options.hint && { hint: options.hint }), text: drafts.get(key) ?? "", onInput: () => { drafts.set(key, field.text); names(); } });
    const bar = parent.ownerDocument.createElement("div"), yes = parent.ownerDocument.createElement("button"), no = parent.ownerDocument.createElement("button");
    const names = () => { yes.textContent = field.empty && sendEmpty || sendLabel; yes.disabled = field.empty && !sendEmpty; };
    bar.className = "standin-bar";
    no.textContent = "×";
    no.onclick = () => onCancel?.();
    yes.onclick = async () => { const sent = await send(field.text, { key: "k", picks: [], lapsed: [], base: undefined, action: "send", question: "none" }); if (sent && "done" in sent) drafts.delete(key); };
    names();
    bar.append(yes, no);
    parent.append(bar);
    return { field, settle: async () => room.full && !field.empty ? "only here" : "kept" };
  },
});
