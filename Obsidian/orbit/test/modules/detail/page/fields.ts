import type { Ground, Life } from "../../../../src/ui/index.ts";
import { claimKeys } from "../../../../src/ui/layers.ts";
import type { Base, ComposerOptions, FieldOptions, Sent, ShowOptions, TextOptions } from "../../../../src/ui/rich-field/types.ts";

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

export const standIn = (life: Life, ground?: Ground) => ({
  field: (parent: HTMLElement, options: FieldOptions) => { const made = area(parent, options); life.own(() => made.el.remove()); return made; },
  show(parent: HTMLElement, { text, shape = "short" }: ShowOptions) { const el = parent.ownerDocument.createElement("div"); el.className = "standin-text"; el.dataset["shape"] = shape; el.textContent = text; parent.append(el); },
  text(parent: HTMLElement, { shape = "short", label, hint = "", draft, base: first, send }: TextOptions) {
    const el = parent.ownerDocument.createElement("div"), key = draft.join("/");
    let base: Base = first, field: ReturnType<typeof area> | null = null, errEl: HTMLElement | null = null;
    const clearErr = () => { errEl?.remove(); errEl = null; };
    const showErr = (words: string) => { clearErr(); errEl = parent.ownerDocument.createElement("div"); errEl.className = "standin-error"; errEl.textContent = words; parent.append(errEl); };
    const draw = () => { el.textContent = base.text || hint; el.toggleAttribute("data-empty", !base.text); };
    const revert = () => {
      const own = field;
      if (!own) return;
      field = null;
      clearErr();
      drafts.delete(key);
      own.el.remove();
      el.hidden = false;
      draw();
      el.focus();
    };
    const save = async () => {
      const own = field;
      if (!own || room.full) return;
      const typed = own.text;
      if (typed === base.text) { field = null; clearErr(); drafts.delete(key); own.el.remove(); el.hidden = false; draw(); return; }
      const from = base, sent: Sent | void = await send(typed, { key: "k", picks: [], lapsed: [], base: from, action: "save", question: "none" });
      if (sent && "failed" in sent) { drafts.set(key, typed); showErr(sent.failed); return; }
      if (field === own) { field = null; clearErr(); own.el.remove(); el.hidden = false; }
      if (sent && "done" in sent) { drafts.delete(key); if (sent.base) base = sent.base; } else drafts.set(key, typed);
      draw();
    };
    const edit = () => {
      if (field) return field;
      el.hidden = true;
      field = area(parent, { shape, label, text: drafts.get(key) ?? base.text, onInput: () => { clearErr(); drafts.set(key, field!.text); }, onSubmit: () => void save() });
      field.el.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); revert(); } });
      field.el.addEventListener("blur", () => { if (!errEl) void save(); });
      field.focus();
      return field;
    };
    Object.assign(el, { className: "standin-text", tabIndex: 0 });
    el.dataset["shape"] = shape;
    el.setAttribute("role", "group");
    el.setAttribute("aria-label", label);
    el.addEventListener("click", edit);
    el.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); edit(); } });
    if (ground) claimKeys(ground, life, event => { if (event.key !== "Escape" || !field || event.target !== field.el) return false; revert(); return true; });
    parent.append(el);
    draw();
    life.own(() => { void save(); el.remove(); });
    return { el, get field() { return field; }, edit, changed(next: Base) { if (!field) { base = next; draw(); } }, async settle() { if (room.full && field) return "only here"; await save(); return "saved"; } };
  },
  composer(parent: HTMLElement, { sendLabel = "Send", sendEmpty, onCancel, send, draft, ...options }: ComposerOptions) {
    const key = draft.join("/"), field = area(parent, { label: options.label, ...(options.hint && { hint: options.hint }), text: drafts.get(key) ?? options.base?.text ?? "", onInput: () => { drafts.set(key, field.text); names(); } });
    const bar = parent.ownerDocument.createElement("div"), yes = parent.ownerDocument.createElement("button"), no = parent.ownerDocument.createElement("button");
    const names = () => { yes.textContent = field.empty && sendEmpty || sendLabel; yes.disabled = field.empty && !sendEmpty; };
    bar.className = "standin-bar";
    no.textContent = "×";
    no.onclick = () => onCancel?.();
    const error = parent.ownerDocument.createElement("div");
    error.className = "standin-error";
    const submit = async (action: string) => {
      const sent = await send(field.text, { key: "k", picks: [], lapsed: [], base: options.base, action, question: "none" });
      if (sent && "failed" in sent) {
        error.textContent = sent.failed;
        parent.append(error);
      } else {
        error.remove();
        if (sent && "done" in sent) drafts.delete(key);
      }
    };
    for (const { id, label, icon } of options.more ?? []) {
      const button = parent.ownerDocument.createElement("button");
      if (icon) button.ariaLabel = label; else button.textContent = label;
      button.onclick = () => submit(id);
      bar.append(button);
    }
    yes.onclick = () => submit("send");
    names();
    bar.append(yes, no);
    parent.append(bar);
    return { field, discard: async () => { drafts.delete(key); }, settle: async () => room.full && !field.empty ? "only here" : "kept" };
  },
});
