import type { Mark } from "../../contracts/detail.ts";
import type { DraftBase } from "../../contracts/editor.ts";
import type { Name } from "../../kernel/index.ts";
import { privateWords } from "../../shared/private.ts";
import { ActionRow, AlertBar, asWritten, Button, fill, h, menu, Native, parseNaturalDate, sentence, state, StateMark, Switch, type Child, type From, type Life, type Property, type State, type ToolbarAction } from "../../ui/index.ts";
import { Blank } from "./blank.ts";
import type { DraftSeen, DraftTarget } from "./drafts.ts";
import { arrange, controlOf, hasValue, takesNull } from "./rules.ts";
import type { Screen } from "./screen.ts";
import { pair, View, words, type DetailForm } from "./base-view.ts";

export class BlankView extends View {
  readonly blank: Blank;
  #text: { focus(): void } | null = null;
  readonly #privateOn: State<boolean>;

  constructor(screen: Screen, blank: Blank, life: Life) {
    const { stay } = blank;
    super(screen, {
      data: blank.data, key: blank.key, stay, values: () => blank.values.value, seen: () => null, change: (name, value) => blank.change(name, value), may: name => blank.may(name), mayMake: name => blank.mayMake(name), make: (name, words, event, _seen, key) => blank.make(name, words, event, key),
      choices: name => blank.code.choices(name, null, stay, blank.privateLocked ? { ...blank.values.peek(), private: true } : blank.values.peek()), nameOf: (name, value) => blank.code.nameOf(name, value, stay),
      problem: () => { const found = blank.trouble.peek(); return found ? { says: found, changed: false } : null; }, forget: () => { blank.trouble.value = null; },
    }, stay.workspace.kind, life, Object.keys(blank.data.parts));
    this.blank = blank;
    this.#privateOn = state(Boolean(blank.values.peek()["private"] || blank.privateLocked));
    life.effect(() => { this.#privateOn.value = Boolean(blank.values.value["private"] || blank.privateLocked); });
    blank.fields = this.drafts;
    let warning: Name | null = null;
    life.effect(() => {
      const failed = this.drafts.failed.value;
      if (warning && blank.trouble.peek() === warning) blank.trouble.value = null;
      warning = null;
      if (!failed) return;
      const field = this.nameOf(failed.replace(/^add:/, ""));
      warning = { zh: `${field[0]}：这台设备存不下草稿。请先腾出空间或复制刚写的内容。`, en: `${field[1]}: the draft could not be saved on this device. Free space or copy what you typed.` };
      blank.trouble.value = warning;
    });
    let had: HTMLElement | null = null;
    life.effect(() => {
      const held = blank.busy.value, element = this.form?.layer.element;
      if (!element) return;
      if (held) had = element.ownerDocument.activeElement as HTMLElement | null;
      element.toggleAttribute("inert", held);
      if (!held && had?.isConnected) had.focus({ preventScroll: true });
    });
  }

  override recordDraft(slot: string, raw: string, base: DraftBase | null, seen?: DraftTarget | null): DraftSeen | null {
    const saved = super.recordDraft(slot, raw, base, seen);
    if (this.drafts.get(slot)) void this.blank.keep();
    return saved;
  }
  typing(name: string, shape: "line" | "long", hint: Name | undefined): Child {
    const { blank, screen } = this, label = this.nameOf(name);
    return h(Native, { key: `${blank.key}:${name}`, mount: (element: HTMLElement, life: Life) => {
      const field = screen.writing(life).field(element, {
        get label() { return screen.say(label); }, get hint() { return screen.say(hint ? pair(hint) : label); },
        text: String(blank.values.peek()[name] ?? ""), onInput: () => { blank.change(name, field.text); },
        ...(shape === "line" ? { shape, onSubmit: () => { this.#text?.focus(); } } : { shape }),
      });
      if (shape === "line") element.querySelector("textarea, [contenteditable='true']")?.setAttribute("data-first", ""); else this.#text = field;
      life.effect(() => { if (screen.desk.at.value === name) life.frame(() => { if (!life.ended) field.focus("end"); }); });
    } });
  }
  protected override rowAction(name: string): ToolbarAction | undefined {
    const field = this.blank.data.fields[name]!;
    if (!field.write || controlOf(field.type) !== "day" || !takesNull(this.blank.data, name) || !hasValue(this.source.values()[name]) || !this.source.may(name)) return undefined;
    return {
      id: `${name}:clear`, icon: "x", label: words.clearDue,
      onPress: ({ at, life }: From) => {
        const line = at.closest(".orbit-property-list-line"), doc = at.ownerDocument;
        this.blank.change(name, null);
        life.frame(() => {
          const word = line?.querySelector<HTMLElement>(".orbit-editable-word");
          if (word && doc.activeElement === doc.body) word.focus({ preventScroll: true });
        });
      },
    };
  }
  get #hasDraftContent(): boolean {
    return this.blank.touched || this.drafts.entries.value.size > 0 || Object.values(this.asked).some(q => q.value.trim().length > 0) || Object.values(this.blank.values.value).some(hasValue);
  }
  heading(): Child {
    if (this.otherAccount && this.#hasDraftContent) return sentence(pair(this.blank.data.creates!.name), {});
    const [name] = Object.entries(this.blank.data.fields).find(([, field]) => field.in === "title")!;
    return this.typing(name, "line", this.blank.data.creates!.asks);
  }
  tools(): readonly ToolbarAction[] { return []; }
  create(event: unknown): Promise<unknown> {
    if (this.otherAccount) return Promise.resolve(null);
    const { blank } = this;
    for (const [name, field] of Object.entries(blank.data.fields)) {
      if (!blank.may(name)) continue;
      const control = controlOf(field.type);
      if (field.make && (control === "one" || control === "line")) {
        const slot = `add:${name}`;
        const raw = (this.asked[name]?.peek() || this.drafts.get(slot)?.text || "").trim();
        if (raw) {
          blank.trouble.value = {
            zh: words.unconfirmedMake[0].replace("{field}", this.nameOf(name)[0]).replace("{text}", raw),
            en: words.unconfirmedMake[1].replace("{field}", this.nameOf(name)[1]).replace("{text}", raw),
          };
          return Promise.resolve(null);
        }
        continue;
      }
      if (control === "words") {
        const slot = `add:${name}`;
        const draft = this.drafts.get(slot);
        const raw = (this.asked[name]?.peek() || draft?.text || "").trim();
        if (raw) {
          blank.change(name, { add: [raw] });
          this.asked[name]!.value = "";
          if (draft) this.drafts.clear(slot, { revision: draft.revision, text: draft.text });
        }
        continue;
      }
      if (control === "number") {
        const draft = this.drafts.get(name);
        const raw = draft?.text.trim() ?? "";
        if (draft && raw) {
          const invalid = this.plainSchema(field.type).validate(raw);
          if (invalid) {
            blank.trouble.value = { zh: invalid[0], en: invalid[1] };
            return Promise.resolve(null);
          }
          blank.change(name, Number(raw));
          this.drafts.clear(name, { revision: draft.revision, text: draft.text });
        }
        continue;
      }
      if (control === "day") {
        const draft = this.drafts.get(name);
        const raw = draft?.text.trim() ?? "";
        if (draft && raw) {
          const parsed = parseNaturalDate(raw);
          const day = parsed && "value" in parsed ? parsed.value : null;
          if (!day) {
            blank.trouble.value = {
              zh: words.invalidDay[0].replace("{field}", this.nameOf(name)[0]).replace("{text}", raw),
              en: words.invalidDay[1].replace("{field}", this.nameOf(name)[1]).replace("{text}", raw),
            };
            return Promise.resolve(null);
          }
          blank.change(name, day);
          this.drafts.clear(name, { revision: draft.revision, text: draft.text });
        }
      }
    }
    return this.screen.desk.create(this.blank, event);
  }

  body(): Child {
    if (this.otherAccount && this.#hasDraftContent) {
      return h(AlertBar, { key: "account-switched", tone: "warn", text: words.accountSwitched });
    }
    const { blank, screen } = this, { creates, fields, parts, kind } = blank.data, values = blank.values.value, workspace = this.workspace, states = creates!.states;
    const arranged = arrange(blank.data, {}, values, new Set(), name => blank.may(name), workspace);
    const hasFieldDraft = (name: string) => this.hasDraft(name) || this.hasDraft(`add:${name}`) || this.focusedRestored.value.has(name);
    const draftFacts = arranged.add.filter(name => hasFieldDraft(name) && fields[name]?.in === "facts");
    const facts = [...arranged.facts, ...draftFacts], add = arranged.add.filter(name => !draftFacts.includes(name)), said = arranged.words;
    const path = Object.entries(fields).filter(([, field]) => field.in === "path").map(([name]) => name);
    const at = states ? String(values[states.field] ?? states.normal) : "", waits = screen.desk.waiting.value.filter(one => one.key !== blank.key).at(-1), trouble = blank.trouble.value;
    const stateProp: Property | null = states ? {
      id: "state", name: words.state, value: pair(states.options[at]!),
      sign: h(StateMark, { state: at as Mark, words: "none" }),
      change: { turn: menu(() => Object.entries(states.options).map(([id, name]) => ({ id: `detail.state.${id}`, label: pair(name), checked: id === at, onPress: () => { blank.change(states.field, id); } }))) as never },
    } : null;
    const { row, rest } = this.settled([...path.filter(name => hasValue(values[name]) || hasFieldDraft(name)), ...facts]);
    const adding = this.adds([...path.filter(name => !hasValue(values[name])), ...add], [], () => undefined);
    return [
      waits && h(AlertBar, { key: "waits", text: fill(words.unfinished, { title: waits.title ? asWritten(waits.title) : words.untitled }), exits: [{ label: words.goOn, onPress: () => screen.desk.resume(waits.key) }, { label: words.discard, onPress: () => screen.desk.forget(waits.key) }] }),
      this.factRow(said, stateProp, null, [], undefined, [], row, adding).child,
      this.facts(rest),
      ...Object.entries(parts).filter(([name, part]) => part.as === "text" && blank.may(name)).map(([name, part]) => this.typing(name, "long", part.empty)),
      workspace === "team" && creates?.private && h(Switch, {
        key: "private", label: pair(privateWords.onlyForMe), on: this.#privateOn,
        ...(blank.privateLocked ? { locked: pair(privateWords.parentLocked) } : { onChange: (next: boolean) => { blank.change("private", next); } }),
        ...(this.#privateOn.value && !blank.code.hasPrivate?.(blank.stay) && { note: pair(privateWords.firstNote) }),
      }),
      trouble && h(AlertBar, { key: "trouble", tone: "crit", text: pair(trouble), ...(blank.overrules.value && { exits: [{ label: pair(blank.overrules.value), onPress: ({ event }: From) => screen.desk.create(blank, event, true) }] as const }) }),
      h(ActionRow, { key: `${kind}:foot`, label: words.doable },
        h(Button, { key: "create", tone: "main", label: words.create, ...(blank.missing && { blocked: pair(creates!.missing) }), onPress: (from: From) => this.create(from.event) })),
    ];
  }
}
