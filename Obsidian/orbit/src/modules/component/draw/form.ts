import type { Asked, BlockDraft, BlockFrame, FormPart } from "../../../contracts/component.ts";
import type { FieldHandle, FieldsService } from "../../../contracts/editor.ts";
import { say } from "../../../shared/block/say.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Checkbox, DateField, h, Native, Picker, PlainField, state,
  type Child, type From, type Life, type PickerOption, type State, type Words,
} from "../../../ui/index.ts";
import { wireActionDescribedBy, type OutcomeHandler } from "./button.ts";

const asPair = (text: string): Words => [text, text];
const YES_RE = /^(?:yes|true|on|1|y|是|有|对|开)$/iu;
const isYes = (raw: string): boolean => YES_RE.test(raw.trim());

function sameValues(a: Readonly<Record<string, string>> | null, b: Readonly<Record<string, string>> | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(k => a[k] === b[k]);
}

function lostPreview(values: Readonly<Record<string, string>>, lang: "zh" | "en"): string {
  const joined = Object.entries(values)
    .filter(([, v]) => v.trim().length > 0)
    .map(([k, v]) => lang === "zh" ? `${k}：${v.trim()}` : `${k}: ${v.trim()}`)
    .join(lang === "zh" ? "，" : ", ");
  return joined.length > 80 ? `${joined.slice(0, 80)}…` : joined;
}

export interface FormSession {
  readonly strings: Map<string, State<string>>;
  readonly checks: Map<string, State<boolean>>;
  readonly problems: Map<string, State<Words | undefined>>;
  readonly pool: { readonly s: State<string>[]; readonly c: State<boolean>[]; readonly p: State<Words | undefined>[] };
  readonly submitting: State<boolean>;
  readonly locked: State<boolean>;
  readonly says: State<string>;
  frame: BlockFrame | null;
  part: FormPart | null;
  formRoot: HTMLElement | null;
  composing: number;
  syncing: boolean;
  syncedDraftId: string | null | undefined;
  syncedDraftValues: Readonly<Record<string, string>> | null;
  lastKept: Readonly<Record<string, string>> | null;
  dispose(): void;
}

export function createFormSession(reserve = 16): FormSession {
  const pool = {
    s: Array.from({ length: reserve }, () => state("")),
    c: Array.from({ length: reserve }, () => state(false)),
    p: Array.from({ length: reserve }, () => state<Words | undefined>(undefined)),
  };
  const strings = new Map<string, State<string>>();
  const checks = new Map<string, State<boolean>>();
  const problems = new Map<string, State<Words | undefined>>();
  const submitting = state(false);
  const locked = state(false);
  const says = state("");
  return {
    strings, checks, problems, pool, submitting, locked, says,
    frame: null, part: null, formRoot: null, composing: 0, syncing: false,
    syncedDraftId: undefined, syncedDraftValues: null, lastKept: null,
    dispose() {
      strings.clear(); checks.clear(); problems.clear();
      submitting.value = false; locked.value = false; says.value = "";
      this.frame = null; this.part = null; this.formRoot = null;
      this.composing = 0; this.syncedDraftId = undefined; this.syncedDraftValues = null; this.lastKept = null;
    },
  };
}

function takeState<T>(pool: State<T>[], initial: T): State<T> {
  const existing = pool.pop();
  if (!existing) return state(initial);
  if (existing.peek() !== initial) existing.value = initial;
  return existing;
}

function collectTyped(session: FormSession, fields: readonly Asked[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of fields) {
    if (field.as === "yes") {
      const on = session.checks.get(field.name)?.peek() ?? false;
      const raw = session.strings.get(field.name)?.peek() ?? "";
      out[field.name] = on ? "yes" : (raw === "no" || field.needed ? "no" : "");
    } else {
      out[field.name] = session.strings.get(field.name)?.peek() ?? "";
    }
  }
  return out;
}

function syncSessionFromDraft(session: FormSession, fields: readonly Asked[], draft: BlockDraft): void {
  for (const field of fields) {
    const start = Object.hasOwn(draft.values, field.name) ? draft.values[field.name]! : (field.start ?? "");
    if (!session.strings.has(field.name)) session.strings.set(field.name, takeState(session.pool.s, start));
    if (field.as === "yes" && !session.checks.has(field.name)) session.checks.set(field.name, takeState(session.pool.c, isYes(start)));
    if (!session.problems.has(field.name)) session.problems.set(field.name, takeState<Words | undefined>(session.pool.p, undefined));
  }
  const firstSync = session.syncedDraftId === undefined;
  const idChanged = !firstSync && draft.id !== session.syncedDraftId;
  const externalChange = !firstSync && !sameValues(draft.values, session.syncedDraftValues) && !sameValues(draft.values, session.lastKept);

  if (firstSync || idChanged || externalChange) {
    session.syncing = true;
    try {
      for (const field of fields) {
        const nextVal = Object.hasOwn(draft.values, field.name) ? draft.values[field.name]! : (field.start ?? "");
        const strSig = session.strings.get(field.name)!;
        if (strSig.peek() !== nextVal) strSig.value = nextVal;
        if (field.as === "yes") {
          const chkSig = session.checks.get(field.name)!;
          const nextBool = isYes(nextVal);
          if (chkSig.peek() !== nextBool) chkSig.value = nextBool;
        }
        const probSig = session.problems.get(field.name)!;
        if (probSig.peek() !== undefined) probSig.value = undefined;
      }
      session.lastKept = collectTyped(session, fields);
    } finally {
      session.syncing = false;
    }
  }
  session.syncedDraftId = draft.id;
  session.syncedDraftValues = { ...draft.values };
}

function flushSessionKeep(session: FormSession): void {
  const { frame, part } = session;
  if (!frame || !part || session.syncing || session.composing > 0 || frame.draft.state === "uncertain") return;
  const next = collectTyped(session, part.fields);
  if (sameValues(next, session.lastKept)) return;
  session.lastKept = next;
  frame.keep(next);
}

function validateField(field: Asked, raw: string): Words | undefined {
  if (raw.length > field.most) return [`最多 ${field.most} 个字。`, `At most ${field.most} characters.`];
  if (field.as === "number" && raw.trim() && !Number.isFinite(Number(raw))) return ["请输入有效数字。", "Enter a valid number."];
  return undefined;
}

export interface FormDrawOptions {
  readonly onOutcome?: OutcomeHandler;
  readonly fieldsService?: FieldsService | null;
  readonly formSession?: FormSession;
}

export function drawForm(
  part: FormPart,
  frame: BlockFrame,
  placeKey: string,
  options: FormDrawOptions = {},
): Child {
  const session = options.formSession ?? createFormSession();
  session.frame = frame;
  session.part = part;
  const draft = frame.draft;
  syncSessionFromDraft(session, part.fields, draft);

  const ready = frame.ready(part.act);
  const isSending = draft.state === "sending" || session.submitting.value;
  const isUncertain = draft.state === "uncertain";
  const isLocked = isSending || isUncertain || Boolean(ready.blocked);
  if (session.locked.peek() !== isLocked) session.locked.value = isLocked;
  const saysText = ready.blocked ?? (ready.says || part.says);
  if (session.says.peek() !== saysText) session.says.value = saysText;

  const lockedReason: Words | undefined = isSending
    ? ["正在提交，请稍等。", "Sending, please wait."]
    : isUncertain
      ? ["请先确认上一次操作是否已完成。", "Check whether the last action already completed first."]
      : ready.blocked ? asPair(ready.blocked) : undefined;

  const handleSubmit = async (from: From) => {
    const row = from.at.closest(".orbit-action-row");
    const syncBtn = () => {
      wireActionDescribedBy(row, "orbit-block-form-says-");
      void Promise.resolve().then(() => wireActionDescribedBy(row, "orbit-block-form-says-"));
    };
    syncBtn();
    const activeFrame = session.frame ?? frame;
    const activePart = session.part ?? part;
    const activeReady = activeFrame.ready(activePart.act);
    if (activeFrame.draft.state === "sending" || activeFrame.draft.state === "uncertain" || session.submitting.peek() || activeReady.blocked) return;

    const invalidEl = session.formRoot?.querySelector<HTMLElement>("[aria-invalid='true']");
    if (invalidEl) { invalidEl.focus(); return; }

    const typed = collectTyped(session, activePart.fields);
    let firstWrong = false;
    for (const field of activePart.fields) {
      const raw = typed[field.name] ?? "";
      const err = field.needed && !raw.trim()
        ? [`请先填写“${field.label}”。`, `Fill in “${field.label}” first.`] as Words
        : validateField(field, raw);
      session.problems.get(field.name)!.value = err;
      if (err) firstWrong = true;
    }
    if (firstWrong) {
      session.formRoot?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
      return;
    }

    if (session.composing === 0 && !sameValues(typed, session.lastKept)) {
      session.lastKept = typed;
      activeFrame.keep(typed);
    }

    session.submitting.value = true;
    session.locked.value = true;
    try {
      const outcome = await activeFrame.run(activeReady, from.event, typed);
      options.onOutcome?.(outcome.says, outcome.done ? outcome.undo : undefined);
    } finally {
      session.submitting.value = false;
      const latest = session.frame ?? activeFrame;
      const latestPart = session.part ?? activePart;
      session.locked.value = latest.draft.state === "sending" || latest.draft.state === "uncertain" || Boolean(latest.ready(latestPart.act).blocked);
      syncBtn();
    }
  };

  const uncertainBar = isUncertain ? h(AlertBar, {
    key: `uncertain:${draft.id ?? "u"}`,
    tone: "warn",
    text: part.act.does === "component.add-row"
      ? ["这条记录可能已写入表格，请先确认。", "This row may already be in the table. Check first."]
      : ["这次提交可能已完成，请先确认。", "This action may have completed already. Check first."],
    exits: [
      {
        label: ["已经有了", "Already there"],
        onPress: () => { const a = session.frame ?? frame; if (a.draft.id) a.drop(a.draft.id); },
      },
      {
        label: ["没有，再加一次", "Not there, add again"],
        onPress: () => {
          const a = session.frame ?? frame;
          const values = collectTyped(session, session.part?.fields ?? part.fields);
          session.lastKept = values;
          a.keep(values);
        },
      },
    ],
  }) : null;

  const lost = !isUncertain ? draft.lost : undefined;
  const lostText = lost ? lostPreview(lost.values, frame.here.language) : "";
  const lostBar = lost && lostText ? h(AlertBar, {
    key: `lost:${lost.id}`,
    tone: "ink",
    text: [`检测到上次未提交的内容（${lostText}），是否填入表单？`, `Found an unsent draft (${lostText}). Fill it in?`],
    exits: [
      {
        label: ["填入", "Fill in"],
        onPress: () => {
          const active = session.frame ?? frame;
          const fields = session.part?.fields ?? part.fields;
          session.syncing = true;
          const filled: Record<string, string> = {};
          try {
            for (const field of fields) {
              const nextVal = Object.hasOwn(lost.values, field.name) ? lost.values[field.name]! : (field.start ?? "");
              filled[field.name] = nextVal;
              session.strings.get(field.name)!.value = nextVal;
              if (field.as === "yes") session.checks.get(field.name)!.value = isYes(nextVal);
              session.problems.get(field.name)!.value = undefined;
            }
          } finally { session.syncing = false; }
          const kept = { ...lost.values, ...filled };
          session.lastKept = kept;
          active.keep(kept);
          active.drop(lost.id);
        },
      },
      { label: ["丢弃", "Discard"], onPress: () => { (session.frame ?? frame).drop(lost.id); } },
    ],
  }) : null;

  const workspace = frame.here.workspace === "alone" ? "personal" : "team";
  const isAddRow = part.act.does === "component.add-row";

  const fieldNodes: Child[] = part.fields.map(field => {
    const strSig = session.strings.get(field.name)!;
    const probSig = session.problems.get(field.name)!;
    const labelWords = asPair(field.label);
    const shared = { ...(lockedReason ? { locked: lockedReason } : {}), ...(probSig.value ? { problem: probSig.value } : {}) };

    if (field.as === "day") {
      return h(DateField, {
        key: `field:${field.name}`, label: labelWords, value: strSig, today: frame.here.today,
        clearable: !field.needed, ...shared,
        onCommit: () => { probSig.value = undefined; flushSessionKeep(session); },
      });
    }
    if (field.as === "choice") {
      const pickerOptions: readonly PickerOption[] = (field.choices ?? []).map(c => ({ id: c.id, label: asWritten(c.text) }));
      return h(Picker, {
        key: `field:${field.name}`, label: labelWords, options: pickerOptions, value: strSig,
        workspace, clearable: !field.needed, searchable: isAddRow || pickerOptions.length > 8, ...shared,
        ...(isAddRow ? { onCreate: (raw: string) => ({ id: raw, label: asWritten(raw) }) } : {}),
        onPick: () => { probSig.value = undefined; flushSessionKeep(session); },
      });
    }
    if (field.as === "yes") {
      const chkSig = session.checks.get(field.name)!;
      return h(Checkbox, {
        key: `field:${field.name}`, label: labelWords, checked: chkSig,
        ...(lockedReason ? { blocked: lockedReason } : {}), ...(probSig.value ? { problem: probSig.value } : {}),
        onChange: (next: boolean) => {
          strSig.value = next ? "yes" : (field.needed ? "no" : "");
          probSig.value = undefined;
          flushSessionKeep(session);
        },
      });
    }
    if (field.as === "long" && options.fieldsService) {
      const fieldsService = options.fieldsService;
      return h(Native, {
        key: `field:long:${field.name}`,
        mount(root: HTMLElement, life: Life) {
          const doc = root.ownerDocument;
          root.className = "orbit orbit-block-long";
          const labelEl = doc.createElement("span");
          labelEl.className = "orbit orbit-field-frame-label";
          labelEl.textContent = field.label;
          const controlWrap = doc.createElement("div");
          controlWrap.className = "orbit orbit-block-long-control";
          const problemEl = doc.createElement("p");
          problemEl.className = "orbit orbit-field-frame-problem";
          problemEl.id = `orbit-block-long-problem-${crypto.randomUUID()}`;
          problemEl.hidden = true;
          root.replaceChildren(labelEl, controlWrap, problemEl);

          const syncProse = () => {
            const next = handle.text;
            if (strSig.peek() !== next) strSig.value = next;
            probSig.value = undefined;
            flushSessionKeep(session);
          };
          const handle: FieldHandle = fieldsService(life).field(controlWrap, {
            text: strSig.peek(), label: field.label, shape: "short", enter: "line",
            onInput: () => { if (!handle.composing && session.composing === 0) syncProse(); },
          });
          life.effect(() => { const v = strSig.value; if (!handle.composing && handle.text !== v) handle.text = v; });
          life.effect(() => { handle.locked = session.locked.value; controlWrap.toggleAttribute("data-locked", handle.locked); });
          life.effect(() => {
            const err = probSig.value;
            problemEl.hidden = !err;
            problemEl.textContent = err ? ((session.frame?.here.language ?? frame.here.language) === "zh" ? err[0] : err[1]) : "";
            controlWrap.toggleAttribute("data-wrong", Boolean(err));
            const textbox = handle.el.querySelector<HTMLElement>("[role='textbox'], [contenteditable='true'], textarea") ?? handle.el;
            const described = (textbox.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(id => Boolean(id) && id !== problemEl.id);
            if (err) {
              textbox.setAttribute("aria-invalid", "true");
              textbox.setAttribute("aria-describedby", [...described, problemEl.id].join(" "));
            } else {
              textbox.removeAttribute("aria-invalid");
              if (described.length) textbox.setAttribute("aria-describedby", described.join(" "));
              else textbox.removeAttribute("aria-describedby");
            }
          });
          life.on(handle.el, "compositionend", syncProse);
          life.on(handle.el, "focusout", () => { if (!handle.composing && session.composing === 0) syncProse(); });
        },
      });
    }
    return h(PlainField, {
      key: `field:${field.name}`, label: labelWords, kind: field.as === "number" ? "number" : "words",
      value: strSig, validate: (raw: string) => validateField(field, raw), ...shared,
    });
  });

  const submitLabel = asPair(part.label || say(frame.here, "Submit", "提交"));
  const submitRow = h(ActionRow, { key: `submit:${placeKey}`, label: submitLabel }, [
    h(Button, {
      key: "submit", tone: "main", label: submitLabel,
      ...(lockedReason ? { blocked: lockedReason } : {}),
      onPress: handleSubmit,
    }),
    h(Native, {
      key: `form-says:${placeKey}`,
      mount(root: HTMLElement, life: Life) {
        const doc = root.ownerDocument;
        const win = doc.defaultView;
        root.className = "orbit orbit-block-says-slot";
        const p = doc.createElement("p");
        p.id = `orbit-block-form-says-${crypto.randomUUID()}`;
        p.className = "orbit orbit-block-says";
        p.textContent = session.says.peek();
        root.replaceChildren(p);

        const row = root.closest<HTMLElement>(".orbit-action-row");
        const hostBlock = root.closest<HTMLElement>(".orbit-block") ?? root.closest<HTMLElement>(".orbit-root");
        session.formRoot = hostBlock;
        if (row) {
          row.setAttribute("data-orbit-form-submit", "");
          life.own(() => {
            row.removeAttribute("data-orbit-form-submit");
            row.removeAttribute("data-kb-open");
          });
        }
        if (hostBlock) {
          hostBlock.setAttribute("data-orbit-form", "");
          life.own(() => {
            hostBlock.removeAttribute("data-orbit-form");
            hostBlock.style.removeProperty("--orbit-kb");
            if (session.formRoot === hostBlock) session.formRoot = null;
          });
        }

        const wire = () => wireActionDescribedBy(row, "orbit-block-form-says-");
        wire();
        life.frame(wire);
        if (row) life.on(row, "focusin", wire);
        life.effect(() => {
          p.textContent = session.says.value;
          session.locked.value;
          wire();
          life.frame(wire);
        });

        let lastKb = 0;
        const updateKeyboardOffset = () => {
          if (!row || !win) return;
          const vv = win.visualViewport;
          const kb = vv ? Math.max(0, Math.round(win.innerHeight - vv.offsetTop - vv.height)) : 0;
          if (hostBlock) hostBlock.style.setProperty("--orbit-kb", `${kb}px`);
          row.toggleAttribute("data-kb-open", kb > 0);
          if (kb > 0 && lastKb === 0 && hostBlock && doc.activeElement instanceof win.HTMLElement && hostBlock.contains(doc.activeElement)) {
            const target = doc.activeElement.closest<HTMLElement>(".orbit-plain-field, .orbit-date-field, .orbit-picker, .orbit-checkbox, .orbit-block-long") ?? doc.activeElement;
            target.scrollIntoView({ block: "nearest" });
          }
          lastKb = kb;
        };
        updateKeyboardOffset();
        if (win) {
          life.on(win, "resize", updateKeyboardOffset);
          if (win.visualViewport) {
            life.on(win.visualViewport as EventTarget, "resize", updateKeyboardOffset);
            life.on(win.visualViewport as EventTarget, "scroll", updateKeyboardOffset);
          }
          life.on(win, "pagehide", () => flushSessionKeep(session));
        }
        life.on(doc, "visibilitychange", () => { if (doc.visibilityState === "hidden") flushSessionKeep(session); });

        if (hostBlock) {
          life.on(hostBlock, "compositionstart", () => { session.composing += 1; });
          life.on(hostBlock, "compositionend", () => {
            session.composing = Math.max(0, session.composing - 1);
            if (session.composing === 0) { flushSessionKeep(session); life.frame(() => flushSessionKeep(session)); }
          });
          life.on(hostBlock, "input", event => {
            if ((event as InputEvent).isComposing || session.composing > 0) return;
            for (const f of session.part?.fields ?? part.fields) {
              const prob = session.problems.get(f.name);
              if (prob?.peek()) prob.value = undefined;
            }
            flushSessionKeep(session);
          });
          life.on(hostBlock, "focusout", () => { if (session.composing === 0) flushSessionKeep(session); });
        }

        let firstEffect = true;
        life.effect(() => {
          for (const f of session.part?.fields ?? part.fields) {
            session.strings.get(f.name)?.value;
            if (f.as === "yes") session.checks.get(f.name)?.value;
          }
          if (firstEffect) { firstEffect = false; return; }
          if (!session.syncing && session.composing === 0) flushSessionKeep(session);
        });
        life.own(() => { if (session.composing === 0) flushSessionKeep(session); });
      },
    }),
  ]);

  return [uncertainBar, lostBar, ...fieldNodes, submitRow];
}
