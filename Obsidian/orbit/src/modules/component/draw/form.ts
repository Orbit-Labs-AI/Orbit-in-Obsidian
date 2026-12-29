import type { Asked, BlockDraft, BlockFrame, FormPart } from "../../../contracts/component.ts";
import type { FieldHandle, FieldsService } from "../../../contracts/editor.ts";
import { say } from "../../../shared/block/say.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Checkbox, DateField, h, Native, Picker, PlainField, state,
  type Child, type From, type Life, type PickerOption, type State, type Words,
} from "../../../ui/index.ts";
import type { OutcomeHandler } from "./button.ts";

const asPair = (text: string): Words => [text, text];
const YES_RE = /^(?:yes|true|on|1|y|是|有|对|开)$/iu;
let formSaysSeq = 0;

function isYes(raw: string): boolean {
  return YES_RE.test(raw.trim());
}

function sameValues(a: Readonly<Record<string, string>> | null, b: Readonly<Record<string, string>> | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

function wireSubmitDescribedBy(row: Element | null): void {
  if (!row) return;
  const btn = row.querySelector<HTMLElement>(".orbit-button");
  const says = row.querySelector<HTMLElement>(".orbit-block-says");
  if (!btn || !says?.id) return;
  const existing = (btn.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  if (!existing.includes(says.id)) {
    existing.push(says.id);
    btn.setAttribute("aria-describedby", existing.join(" "));
  }
}

function lostPreview(values: Readonly<Record<string, string>>, lang: "zh" | "en"): string {
  const parts = Object.entries(values)
    .filter(([, value]) => value.trim().length > 0)
    .map(([key, value]) => lang === "zh" ? `${key}：${value.trim()}` : `${key}: ${value.trim()}`);
  const joined = parts.join(lang === "zh" ? "，" : ", ");
  return joined.length > 80 ? `${joined.slice(0, 80)}…` : joined;
}

export interface FormSession {
  readonly strings: Map<string, State<string>>;
  readonly checks: Map<string, State<boolean>>;
  readonly problems: Map<string, State<Words | undefined>>;
  readonly stringPool: State<string>[];
  readonly checkPool: State<boolean>[];
  readonly problemPool: State<Words | undefined>[];
  readonly submitting: State<boolean>;
  readonly lockedState: State<boolean>;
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
  const strings = new Map<string, State<string>>();
  const checks = new Map<string, State<boolean>>();
  const problems = new Map<string, State<Words | undefined>>();
  const stringPool: State<string>[] = [];
  const checkPool: State<boolean>[] = [];
  const problemPool: State<Words | undefined>[] = [];
  for (let i = 0; i < reserve; i += 1) {
    stringPool.push(state(""));
    checkPool.push(state(false));
    problemPool.push(state<Words | undefined>(undefined));
  }
  const submitting = state(false);
  const lockedState = state(false);
  return {
    strings,
    checks,
    problems,
    stringPool,
    checkPool,
    problemPool,
    submitting,
    lockedState,
    frame: null,
    part: null,
    formRoot: null,
    composing: 0,
    syncing: false,
    syncedDraftId: undefined,
    syncedDraftValues: null,
    lastKept: null,
    dispose() {
      strings.clear();
      checks.clear();
      problems.clear();
      submitting.value = false;
      lockedState.value = false;
      this.frame = null;
      this.part = null;
      this.formRoot = null;
      this.composing = 0;
      this.syncedDraftId = undefined;
      this.syncedDraftValues = null;
      this.lastKept = null;
    },
  };
}

const standaloneSessions = new Map<string, FormSession>();

function sessionFor(placeKey: string, provided?: FormSession): FormSession {
  if (provided) return provided;
  let existing = standaloneSessions.get(placeKey);
  if (!existing) {
    existing = createFormSession();
    standaloneSessions.set(placeKey, existing);
  }
  return existing;
}

function takeState<T>(pool: State<T>[], initial: T): State<T> {
  const existing = pool.pop();
  if (existing) {
    if (existing.peek() !== initial) existing.value = initial;
    return existing;
  }
  return state(initial);
}

function ensureFieldSignals(session: FormSession, fields: readonly Asked[], draft: BlockDraft): void {
  for (const field of fields) {
    const startVal = Object.hasOwn(draft.values, field.name) ? draft.values[field.name]! : (field.start ?? "");
    if (!session.strings.has(field.name)) session.strings.set(field.name, takeState(session.stringPool, startVal));
    if (field.as === "yes" && !session.checks.has(field.name)) session.checks.set(field.name, takeState(session.checkPool, isYes(startVal)));
    if (!session.problems.has(field.name)) session.problems.set(field.name, takeState<Words | undefined>(session.problemPool, undefined));
  }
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
  ensureFieldSignals(session, fields, draft);
  const firstSync = session.syncedDraftId === undefined;
  const idChanged = !firstSync && draft.id !== session.syncedDraftId;
  const externalValueChange = !firstSync
    && session.composing === 0
    && !session.submitting.peek()
    && !sameValues(draft.values, session.syncedDraftValues)
    && !sameValues(draft.values, session.lastKept);

  if (firstSync || idChanged || externalValueChange) {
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
  const frame = session.frame;
  const part = session.part;
  if (!frame || !part || session.syncing || session.composing > 0 || frame.draft.state === "uncertain") return;
  const next = collectTyped(session, part.fields);
  if (sameValues(next, session.lastKept)) return;
  session.lastKept = next;
  frame.keep(next);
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
  const session = sessionFor(placeKey, options.formSession);
  session.frame = frame;
  session.part = part;
  const draft = frame.draft;
  syncSessionFromDraft(session, part.fields, draft);

  const ready = frame.ready(part.act);
  const isSending = draft.state === "sending" || session.submitting.value;
  const isUncertain = draft.state === "uncertain";
  const isLocked = isSending || isUncertain || Boolean(ready.blocked);
  if (session.lockedState.peek() !== isLocked) session.lockedState.value = isLocked;

  const lockedReason: Words | undefined = isSending
    ? ["正在提交，请稍等。", "Sending, please wait."]
    : isUncertain
      ? ["请先确认上一次是否已经加上。", "Check whether the last entry was already added first."]
      : ready.blocked
        ? asPair(ready.blocked)
        : undefined;

  const validateField = (field: Asked, raw: string): Words | undefined => {
    if (raw.length > field.most) {
      return [`最多 ${field.most} 个字。`, `At most ${field.most} characters.`];
    }
    if (field.as === "number" && raw.trim() && !Number.isFinite(Number(raw))) {
      return ["请输入有效数字。", "Enter a valid number."];
    }
    return undefined;
  };

  const handleSubmit = async (from: From) => {
    const row = from.at.closest(".orbit-action-row");
    const syncBtn = () => {
      wireSubmitDescribedBy(row);
      void Promise.resolve().then(() => wireSubmitDescribedBy(row));
    };
    syncBtn();
    const activeFrame = session.frame ?? frame;
    const activePart = session.part ?? part;
    if (activeFrame.draft.state === "sending" || activeFrame.draft.state === "uncertain" || session.submitting.peek() || ready.blocked) return;

    const invalidEl = session.formRoot?.querySelector<HTMLElement>("[aria-invalid='true']");
    if (invalidEl) {
      invalidEl.focus();
      return;
    }

    const typed = collectTyped(session, activePart.fields);
    let firstWrong: string | null = null;
    for (const field of activePart.fields) {
      const raw = typed[field.name] ?? "";
      const err = field.needed && !raw.trim()
        ? [`请先填写“${field.label}”。`, `Fill in “${field.label}” first.`] as Words
        : validateField(field, raw);
      session.problems.get(field.name)!.value = err;
      if (err && !firstWrong) firstWrong = field.name;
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
    session.lockedState.value = true;
    try {
      const outcome = await activeFrame.run(ready, from.event, typed);
      options.onOutcome?.(outcome.says, outcome.done ? outcome.undo : undefined);
    } finally {
      session.submitting.value = false;
      const latest = session.frame ?? activeFrame;
      session.lockedState.value = latest.draft.state === "sending" || latest.draft.state === "uncertain" || Boolean(ready.blocked);
      syncBtn();
    }
  };

  const uncertainBar = isUncertain
    ? h(AlertBar, {
      key: `uncertain:${draft.id ?? "u"}`,
      tone: "warn",
      text: part.act.does === "component.add-row"
        ? ["这一次可能已经写进表格了，请先看一下。", "This row may already be in the table. Check first."]
        : ["这一次可能已经完成，请先看一下。", "This may have been done already. Check first."],
      exits: [
        {
          label: ["已经有了", "Already there"],
          onPress: () => {
            const active = session.frame ?? frame;
            if (active.draft.id) active.drop(active.draft.id);
          },
        },
        {
          label: ["没有，再加一次", "Not there, add again"],
          onPress: () => {
            const active = session.frame ?? frame;
            const values = collectTyped(session, session.part?.fields ?? part.fields);
            session.lastKept = values;
            active.keep(values);
          },
        },
      ],
    })
    : null;

  const lost = !isUncertain ? draft.lost : undefined;
  const lostText = lost ? lostPreview(lost.values, frame.here.language) : "";
  const lostBar = lost && lostText
    ? h(AlertBar, {
      key: `lost:${lost.id}`,
      tone: "ink",
      text: [
        `这里有上次没提交的内容（${lostText}），要填进来吗？`,
        `Unsent draft from earlier (${lostText}). Fill it in?`,
      ],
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
            } finally {
              session.syncing = false;
            }
            const kept = { ...lost.values, ...filled };
            session.lastKept = kept;
            active.keep(kept);
            active.drop(lost.id);
          },
        },
        {
          label: ["丢弃", "Discard"],
          onPress: () => {
            (session.frame ?? frame).drop(lost.id);
          },
        },
      ],
    })
    : null;

  const workspace = frame.here.workspace === "alone" ? "personal" : "team";

  const fieldNodes: Child[] = part.fields.map(field => {
    const strSig = session.strings.get(field.name)!;
    const probSig = session.problems.get(field.name)!;
    const labelWords = asPair(field.label);

    if (field.as === "day") {
      return h(DateField, {
        key: `field:${field.name}`,
        label: labelWords,
        value: strSig,
        today: frame.here.today,
        clearable: !field.needed,
        ...(lockedReason ? { locked: lockedReason } : {}),
        ...(probSig.value ? { problem: probSig.value } : {}),
        onCommit: () => {
          probSig.value = undefined;
          flushSessionKeep(session);
        },
      });
    }

    if (field.as === "choice") {
      const pickerOptions: readonly PickerOption[] = (field.choices ?? []).map(choice => ({
        id: choice.id,
        label: asWritten(choice.text),
      }));
      return h(Picker, {
        key: `field:${field.name}`,
        label: labelWords,
        options: pickerOptions,
        value: strSig,
        workspace,
        clearable: !field.needed,
        searchable: pickerOptions.length > 8,
        ...(lockedReason ? { locked: lockedReason } : {}),
        ...(probSig.value ? { problem: probSig.value } : {}),
        onPick: () => {
          probSig.value = undefined;
          flushSessionKeep(session);
        },
      });
    }

    if (field.as === "yes") {
      const chkSig = session.checks.get(field.name)!;
      return h(Checkbox, {
        key: `field:${field.name}`,
        label: labelWords,
        checked: chkSig,
        ...(lockedReason ? { blocked: lockedReason } : {}),
        ...(probSig.value ? { problem: probSig.value } : {}),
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
          problemEl.hidden = true;

          root.replaceChildren(labelEl, controlWrap, problemEl);

          const handle: FieldHandle = fieldsService(life).field(controlWrap, {
            text: strSig.peek(),
            label: field.label,
            shape: "short",
            enter: "line",
            onInput: () => {
              if (handle.composing || session.composing > 0) return;
              const next = handle.text;
              if (strSig.peek() !== next) strSig.value = next;
              probSig.value = undefined;
              flushSessionKeep(session);
            },
          });

          life.effect(() => {
            const desired = strSig.value;
            if (!handle.composing && handle.text !== desired) handle.text = desired;
          });
          life.effect(() => {
            handle.locked = session.lockedState.value;
            controlWrap.toggleAttribute("data-locked", handle.locked);
          });
          life.effect(() => {
            const err = probSig.value;
            if (err) {
              problemEl.hidden = false;
              const lang = session.frame?.here.language ?? frame.here.language;
              problemEl.textContent = lang === "zh" ? err[0] : err[1];
              controlWrap.setAttribute("data-wrong", "");
            } else {
              problemEl.hidden = true;
              problemEl.textContent = "";
              controlWrap.removeAttribute("data-wrong");
            }
          });
          life.on(handle.el, "compositionend", () => {
            const next = handle.text;
            if (strSig.peek() !== next) strSig.value = next;
            flushSessionKeep(session);
          });
          life.on(handle.el, "focusout", () => {
            if (!handle.composing && session.composing === 0) {
              const next = handle.text;
              if (strSig.peek() !== next) strSig.value = next;
              flushSessionKeep(session);
            }
          });
        },
      });
    }

    return h(PlainField, {
      key: `field:${field.name}`,
      label: labelWords,
      kind: field.as === "number" ? "number" : "words",
      value: strSig,
      validate: (raw: string) => validateField(field, raw),
      ...(lockedReason ? { locked: lockedReason } : {}),
      ...(probSig.value ? { problem: probSig.value } : {}),
    });
  });

  const saysText = ready.blocked ?? (ready.says || part.says);
  const submitLabel = asPair(part.label || say(frame.here, "Submit", "提交"));
  const submitRow = h(ActionRow, { key: `submit:${placeKey}`, label: submitLabel }, [
    h(Button, {
      key: "submit",
      tone: "main",
      label: submitLabel,
      ...(lockedReason ? { blocked: lockedReason } : {}),
      onPress: handleSubmit,
    }),
    h(Native, {
      key: `form-says:${placeKey}:${saysText}:${lockedReason ? 1 : 0}`,
      mount(root: HTMLElement, life: Life) {
        const doc = root.ownerDocument;
        const win = doc.defaultView;
        const saysId = `orbit-block-form-says-${++formSaysSeq}`;
        root.className = "orbit orbit-block-says-slot";
        const p = doc.createElement("p");
        p.id = saysId;
        p.className = "orbit orbit-block-says";
        p.textContent = saysText;
        root.replaceChildren(p);

        const row = root.closest<HTMLElement>(".orbit-action-row");
        const hostBlock = root.closest<HTMLElement>(".orbit-block") ?? root.closest<HTMLElement>(".orbit-root");
        session.formRoot = hostBlock;
        if (row) {
          row.setAttribute("data-orbit-form-submit", "");
          life.own(() => {
            row.removeAttribute("data-orbit-form-submit");
            row.style.removeProperty("--orbit-kb");
          });
        }
        if (hostBlock) {
          hostBlock.setAttribute("data-orbit-form", "");
          life.own(() => {
            hostBlock.removeAttribute("data-orbit-form");
            if (session.formRoot === hostBlock) session.formRoot = null;
          });
        }

        const wire = () => wireSubmitDescribedBy(row);
        wire();
        life.frame(wire);
        if (row) life.on(row, "focusin", wire);

        const updateKeyboardOffset = () => {
          if (!row || !win) return;
          const vv = win.visualViewport;
          const kb = vv ? Math.max(0, Math.round(win.innerHeight - vv.offsetTop - vv.height)) : 0;
          row.style.setProperty("--orbit-kb", `${kb}px`);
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
        life.on(doc, "visibilitychange", () => {
          if (doc.visibilityState === "hidden") flushSessionKeep(session);
        });

        if (hostBlock) {
          life.on(hostBlock, "compositionstart", () => {
            session.composing += 1;
          });
          life.on(hostBlock, "compositionend", () => {
            session.composing = Math.max(0, session.composing - 1);
            if (session.composing === 0) {
              flushSessionKeep(session);
              life.frame(() => flushSessionKeep(session));
            }
          });
          life.on(hostBlock, "input", event => {
            if ((event as InputEvent).isComposing || session.composing > 0) return;
            for (const field of session.part?.fields ?? part.fields) {
              const prob = session.problems.get(field.name);
              if (prob?.peek()) prob.value = undefined;
            }
            flushSessionKeep(session);
          });
          life.on(hostBlock, "focusout", () => {
            if (session.composing === 0) flushSessionKeep(session);
          });
        }

        let firstEffect = true;
        life.effect(() => {
          for (const field of session.part?.fields ?? part.fields) {
            session.strings.get(field.name)?.value;
            if (field.as === "yes") session.checks.get(field.name)?.value;
          }
          if (firstEffect) {
            firstEffect = false;
            return;
          }
          if (session.syncing || session.composing > 0) return;
          flushSessionKeep(session);
        });

        life.own(() => {
          if (session.composing === 0) flushSessionKeep(session);
        });
      },
    }),
  ]);

  return [uncertainBar, lostBar, ...fieldNodes, submitRow];
}
