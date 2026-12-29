import { createElement } from "preact";
import { h, state, type Child, type Ground, type Live, type State } from "../../component.ts";
import { Draft, type Plain, type Values } from "../../draft.ts";
import { keepWords } from "../../unsent.ts";
import { askBeforeLoss } from "../../word-loss.ts";
import type { Host } from "../../host.ts";
import { composing, openLayer, roomOf, type Layer, type Reason } from "../../layers.ts";
import type { Life } from "../../life.ts";
import type { From, Opens } from "../../press.ts";
import { asWritten, fill, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { toast, untoast } from "../toast/toast.ts";
import type { ToolbarAction } from "../toolbar/toolbar.ts";
import { Dialog, PAGE_BELOW_PX, type News } from "./dialog.ts";

export type Form<V extends Values> = Pick<Draft<V>, "values" | "changed" | "busy"> & {
  readonly fields: { readonly [K in keyof V]: State<V[K]> };
  readonly layer: Layer;
  /** Shows another matter in this window, such as a subtask. Size and place stay, what was typed here is kept, and there is a way back. */
  go<N extends Values>(next: DialogSpec<N>): void;
  /** Shows another matter in the place of this one, such as the next of a list: size and place stay, and nothing leads back to this one. */
  instead<N extends Values>(next: DialogSpec<N>): void;
  /** To the matter from which one came to this one. */
  back(): void;
  /** Opens a second window that belongs to this one, such as an agent beside its task. A narrow window shows it in this one, with a way back. */
  beside<N extends Values>(next: DialogSpec<N>): void;
};

export type DialogSpec<V extends Values> = {
  /** What it is about, such as `task:T-42`. The same matter is never open twice, and its draft goes by this name. */
  readonly key: string;
  readonly title: Words;
  /** What is stored. As a live value it also brings what others write while the dialog is open. */
  readonly start: V | Live<V>;
  readonly draw: (form: Form<V>) => Child;
  /** Drawn in the place of the title, for one that can be changed there. */
  readonly heading?: (form: Form<V>) => Child;
  readonly tools?: (form: Form<V>) => readonly ToolbarAction[];
  readonly save?: {
    readonly label: Words;
    /**
     * `changes` holds only what the member has typed: writing that alone never undoes the work of others. It runs only when he
     * has decided about every field that others have changed too. If it rejects, nothing may have been stored. With `false` the
     * member has thought better of it, such as in the file dialog of the system, and the window stays.
     */
    readonly run: (values: V, changes: Partial<V>) => Promise<unknown>;
    /** Cancel can be pressed while it runs: whoever wrote `run` ends the work in `onClose`. */
    readonly stops?: true;
    readonly refuse?: (values: V) => Words | null;
  };
  /** Fields that the device never keeps and that are never quoted, such as the key of an account. */
  readonly secret?: readonly (keyof V & string)[];
  /** What the member knows a field by, where no control with a label writes into it: a conflict has to say which one it is about. */
  readonly names?: { readonly [K in keyof V]?: Words };
  readonly width?: "small" | "medium" | "large" | "wide" | "full";
  readonly surface?: string;
  readonly onClose?: (reason: Reason) => void;
  /** Asked before a person leaves it, also by the way back: true keeps it open, and `go` leaves it later. */
  readonly holds?: (go: () => void) => boolean;
};

const words = {
  unsaved: ["没有保存。{where}", "Not saved. {where}"],
  failed: ["没有保存成功：{reason}。{where}", "Could not be saved: {reason}. {where}"],
  failedOnly: ["没有保存成功。{where}", "Could not be saved. {where}"],
  kept: ["输入的内容还留着。", "What you typed is kept."],
  keptButSecret: ["输入的内容还留着，只有密钥没有留下。", "What you typed is kept, except the secret."],
  unkept: ["这台设备存不下输入的内容，关闭应用后就会丢失。请先保存或复制。", "This device has no room to store what you typed; it will be lost when the app closes. Save or copy it first."],
  pending: ["草稿仍在写入这台设备。", "The draft is still being written to this device."],
  elsewhere: ["窗口关闭时“{title}”尚未保存。输入的内容已保留，重新打开即可继续编辑。", "{title} was not saved when its window closed. Your draft was kept; reopen it to continue."],
  newer: ["已保存；之后输入的内容还没有保存。", "Saved; what you typed since is not saved yet."],
  restored: ["这是上次没有保存的内容。", "This is what was not saved last time."],
  both: ["别人也改了你写的这一处。", "Somebody has also changed what you wrote here."],
  bothProtected: ["别人也改了一项受保护的内容。它的内容不在这里显示。", "Somebody has also changed something that is protected. What it says is not shown here."],
  yours: ["你写的：", "You wrote:"],
  now: ["现在是：", "It now says:"],
  empty: ["空", "Empty"],
  yes: ["是", "Yes"],
  no: ["否", "No"],
  bothNamed: ["别人也改了“{name}”。", "Somebody has also changed “{name}”."],
  bothNamedTo: ["别人也改了“{name}”，现在是：", "Somebody has also changed “{name}”. It now says:"],
  bothSecret: ["别人也改了“{name}”。它的内容不在这里显示。", "Somebody has also changed “{name}”. What it says is not shown here."],
  choose: ["先选好用哪一份，再保存。", "Choose which version to keep, then save."],
  mine: ["用我的", "Keep mine"],
  theirs: ["用对方的", "Take theirs"],
  saving: ["正在保存…", "Saving…"],
  again: ["重新打开", "Open again"],
  discard: ["放弃这些内容", "Discard it"],
  cancel: ["取消", "Cancel"],
  given: ["已放弃刚才输入的内容。", "Your unsent text was discarded."],
  undo: ["撤销", "Undo"],
} satisfies Record<string, Words>;

const isLive = <V extends Values>(start: V | Live<V>): start is Live<V> => typeof (start as Live<V>).peek === "function";
const quoteOf = (value: Plain) => typeof value === "string" || typeof value === "number" ? String(value) : undefined;
/** Any value in words, so that a field without a name can be known by what stands in it. */
function shown(value: Plain): Words {
  if (value === null || value === "") return words.empty;
  if (typeof value === "boolean") return value ? words.yes : words.no;
  if (typeof value !== "object") return asWritten(String(value));
  const parts = Array.isArray(value) ? value.map(shown) : Object.entries(value).map(([name, part]) => fill(["{name}：{part}", "{name}: {part}"], { name, part: shown(part) }));
  return parts.length ? [parts.map(([zh]) => zh).join("、"), parts.map(([, en]) => en).join(", ")] : words.empty;
}

/** Why a save was refused, in our own words. The operations of Orbit give these reasons as `reason`. */
const REASONS: Readonly<Record<string, Words>> = {
  forbidden: ["你在这里没有这样做的权限", "you are not allowed to do this here"],
  "not-allowed": ["你在这里没有这样做的权限", "you are not allowed to do this here"],
  "read-only": ["这里为只读", "this is read-only"],
  invalid: ["有一项内容不符合要求", "something in it is not valid"],
  "too-large": ["内容太长", "it is too long"],
  "too-long": ["内容太长", "it is too long"],
  missing: ["它已不存在", "it no longer exists"],
  deleted: ["它已不存在", "it no longer exists"],
  conflict: ["别人刚刚也改了它", "somebody else has just changed it"],
  stale: ["别人刚刚也改了它", "somebody else has just changed it"],
};
const KINDS: ReadonlySet<string> = new Set(["AbortError", "NetworkError", "RangeError", "Refusal", "SyntaxError", "TimeoutError", "TypeError"]);

/** What is left of an error of a form with a secret: nothing that a service has said, since nobody can tell whether it repeats a key. */
class Withheld extends Error {
  readonly why: Words | null;
  constructor(error: unknown) {
    const { name, reason } = (typeof error === "object" && error !== null ? error : {}) as { readonly name?: unknown; readonly reason?: unknown };
    const kind = typeof name === "string" && KINDS.has(name) ? name : "Error", known = typeof reason === "string" && Object.hasOwn(REASONS, reason) ? reason : null;
    super(`A form with a secret was not saved: ${known ? `${kind}, ${known}` : kind}`);
    this.why = known === null ? null : REASONS[known]!;
  }
}

function notSaved(error: unknown, where: Words): Words {
  const reason = error instanceof Withheld ? error.why : error instanceof Error ? error.message : String(error);
  return reason === null ? fill(words.failedOnly, { where }) : fill(words.failed, { reason, where });
}

/** One matter: its draft and the window that shows it now. It lives as long as one of them, or words that only it still holds, are needed. */
class Matter<V extends Values> {
  spec: DialogSpec<V>;
  readonly draft: Draft<V>;
  pane: DialogWindow | null = null;
  form!: Form<V>;
  /** What had the focus when another matter came over this one. */
  returns: HTMLElement | null = null;
  #ground: Ground;
  #owner: Life;
  #life: Life | null = null;
  /** It was open before and is not settled yet: a write still runs, or the device has no room for its words. */
  #resumed = false;
  #allowed = false;
  #closingDraft = false;
  #leftSecret = false;
  readonly #restored: State<boolean>;
  /** The last write took what was typed before it, and more was typed since. */
  readonly #newer = state(false);
  /** The member wanted to save, and something has to be put right first. */
  readonly #held = state(false);

  constructor(ground: Ground, owner: Life, spec: DialogSpec<V>) {
    const { host } = ground;
    this.spec = spec;
    this.#ground = ground;
    this.#owner = owner;
    this.draft = new Draft(spec.key, isLive(spec.start) ? spec.start.peek() : spec.start, keepWords(host, ["ui", "dialog", spec.key], { dialog: true, legacy: `draft:${spec.key}`, secret: spec.secret ?? [] }), host.clock);
    this.#restored = state(this.draft.restored);
  }

  /** It comes into a window. */
  enter(ground: Ground, owner: Life, spec: DialogSpec<V>, pane: DialogWindow, layer: Layer, again: boolean) {
    const { draft } = this, { start } = spec;
    this.spec = spec;
    this.pane = pane;
    this.#ground = ground;
    this.#owner = owner;
    this.#resumed = again;
    this.#life = layer.life.child();
    this.form = { fields: draft.fields, values: draft.values, changed: draft.changed, busy: draft.busy, layer, go: next => { pane.go(next); }, instead: next => { pane.instead(next); }, back: () => { pane.back(); }, beside: next => { pane.beside(next); } };
    if (again) draft.follow(isLive(start) ? start.peek() : start);
    if (isLive(start)) this.#life.effect(() => { draft.follow(start.value); });
  }

  /** It has left its window. */
  holds(go: () => void) {
    if (this.#allowed) { this.#allowed = false; return false; }
    if (this.#closingDraft || this.spec.holds?.(go)) return true;
    const { draft } = this, secret = this.spec.secret?.some(key => draft.fields[key]?.edit.peek()) ?? false;
    if (!draft.changed.peek()) return false;
    const current = this.pane, edits = draft.values.peek();
    const unchanged = () => current && this.pane === current && draft.values.peek() === edits;
    if (draft.receipt?.state.peek() === "waiting") {
      this.#closingDraft = true;
      void draft.receipt.wait().then(() => {
        this.#closingDraft = false;
        if (unchanged()) go();
      });
      return true;
    }
    if (!secret && !draft.unkept.peek()) return false;
    this.#closingDraft = true;
    const question = askBeforeLoss(this.#ground, this.form.layer.element, secret, () => {
      if (!unchanged()) return;
      if (!secret) draft.discard();
      this.#allowed = true;
      go();
    });
    if (question) question.life.own(() => { this.#closingDraft = false; });
    else this.#closingDraft = false;
    return true;
  }

  left(reason: Reason) {
    const { draft } = this, { home } = this.#ground.host, open = draft.changed.peek() && !draft.busy.peek();
    this.pane = this.returns = null;
    this.#life?.end();
    this.#leftSecret = false;
    for (const name of this.spec.secret ?? []) {
      const field = draft.fields[name];
      if (!field?.edit.peek()) continue;
      this.#leftSecret = true;
      field.drop();
    }
    draft.flush();
    if (open && reason === "window") { if (this.#ground.win.peek() !== home.win.peek()) toast(home, { key: this.#about, tone: "warn", text: fill(words.elsewhere, { title: this.spec.title }) }); }
    else if (open && reason !== "done") this.#tell(fill(words.unsaved, { where: this.#where() }));
    this.#release();
    this.spec.onClose?.(reason);
  }

  async save() {
    const { save, secret = [] } = this.spec, { draft } = this;
    if (!save) return;
    if (save.refuse?.(draft.values.peek())) { this.#held.value = true; return; }
    if (!draft.busy.peek()) this.#newer.value = false;
    let stays = false;
    const began = this.pane, outcome = await draft.save(async (values, changes) => {
      try { stays = await save.run(values, changes) === false; } catch (error) { throw secret.length ? new Withheld(error) : error; }
    });
    if (outcome === "busy") return;
    this.#held.value = outcome === "overtaken";
    if (outcome === "overtaken") return;
    this.#restored.value = false;
    this.#newer.value = outcome === "stored, but newer input waits";
    const now = this.pane, failure = draft.failure.peek();
    if (failure) this.#ground.host.report(failure.error);
    if (outcome === "stored" && now === began && !stays) now?.leave(this, "done");
    if (outcome !== "stored" && !now) this.#tell(failure ? notSaved(failure.error, this.#where()) : words.newer);
    this.#release();
  }

  /** Gives up what was typed, at once and without a question, because it can be taken back. */
  cancel() {
    const typed = this.draft.changed.peek() ? this.draft.typed() : null, ground = this.#ground, owner = this.#owner, { spec } = this;
    this.draft.discard();
    this.pane?.leave(this, "closed");
    if (!typed || owner.ended) return;
    owner.own(toast(ground, { key: this.#about, text: words.given, action: { label: words.undo, onPress: () => {
      openDialog(ground, owner, spec);
      deskOf(ground.host).get(spec.key)?.draft.retype(typed);
    } } }).close);
  }

  /** Everything that holds now, each for itself, so that no line hides another. */
  news(): News[] {
    const { draft, spec: { save } } = this, lines: News[] = [], failure = draft.failure.value, refused = this.#held.value ? save?.refuse?.(draft.values.value) : null, both = draft.overtaken.value;
    if (refused) lines.push({ key: "refused", tone: "danger", answers: true, text: refused });
    if (this.#held.value && both.length) lines.push({ key: "choose", tone: "danger", answers: true, text: words.choose });
    if (failure) lines.push({ key: "failed", tone: "danger", answers: true, text: notSaved(failure.error, draft.unkept.value || draft.receipt?.state.value === "waiting" || !Object.keys(draft.fields).length ? ["", ""] : words.kept) });
    lines.push(...both.map(name => this.#conflict(name)));
    if (draft.unkept.value) lines.push({ key: "unkept", tone: "danger", text: words.unkept });
    if (this.#newer.value && draft.changed.value) lines.push({ key: "newer", text: words.newer });
    if (this.#resumed && draft.busy.value) lines.push({ key: "saving", text: words.saving });
    if (this.#restored.value && draft.changed.value) lines.push({ key: "restored", text: words.restored, actions: h(Button, { icon: "trash-2", label: words.discard, onPress: () => draft.discard() }) });
    return lines;
  }

  /** One line for one field: its name with what is stored now, or without a name the two versions, or that it is protected. */
  #conflict(of: keyof V & string): News {
    const { draft: { fields }, spec: { secret = [], names } } = this, field = fields[of], name = names?.[of] ?? field.called.value, hidden = secret.includes(of), stored = hidden ? null : field.stored.value, quote = hidden ? undefined : quoteOf(stored);
    const [text, quotes]: readonly [Words, News["quotes"]] =
      hidden ? [name ? fill(words.bothSecret, { name }) : words.bothProtected, []]
      : !name ? [words.both, [{ by: words.yours, text: shown(field.value) }, { by: words.now, text: shown(stored) }]]
      : quote === undefined ? [fill(words.bothNamed, { name }), []] : [fill(words.bothNamedTo, { name }), [{ text: asWritten(quote) }]];
    return { key: `both:${of}`, tone: "notice", text, quotes, actions: [
      h(Button, { icon: "check", label: words.mine, onPress: () => field.insist() }),
      h(Button, { icon: "undo-2", label: words.theirs, onPress: () => field.yield() }),
    ] };
  }

  foot(): Child {
    const { save } = this.spec;
    return save && [
      h(Button, { key: "cancel", label: words.cancel, blocked: this.draft.busy.value && !save.stops ? words.saving : undefined, onPress: () => this.cancel() }),
      h(Button, { key: "save", label: save.label, tone: "main", onPress: () => this.save() }),
    ];
  }

  get #about() { return `dialog:${this.spec.key}`; }

  #where(): Words {
    const { draft } = this;
    if (draft.receipt?.state.peek() === "waiting") return words.pending;
    return draft.unkept.peek() ? words.unkept : this.#leftSecret ? words.keptButSecret : words.kept;
  }

  /** Said in the corner after it was closed. It stays if the words would be lost with the program. */
  #tell(text: Words) {
    const ground = this.#ground, owner = this.#owner, { spec } = this;
    if (owner.ended) return;
    owner.own(toast(ground, { key: this.#about, text, lasting: this.draft.unkept.peek(), action: { label: words.again, onPress: () => { openDialog(ground, owner, spec); } } }).close);
  }

  #release() {
    const matters = deskOf(this.#ground.host), { draft, spec: { key } } = this;
    if (!this.pane && !draft.busy.peek() && !draft.unkept.peek() && matters.get(key) === this as unknown as Matter<Values>) matters.delete(key);
  }
}

const desks = new WeakMap<Host, Map<string, Matter<Values>>>();
function deskOf(host: Host) {
  let desk = desks.get(host);
  if (!desk) desks.set(host, desk = new Map());
  return desk;
}

/** One window with the matter that it shows and those from which one came to it. */
class DialogWindow {
  readonly layer: Layer | null;
  readonly #ground: Ground;
  readonly #owner: Life;
  readonly #pages = state<readonly Matter<Values>[]>([]);
  #second: DialogWindow | null = null;

  constructor(ground: Ground, owner: Life, spec: DialogSpec<Values>, partner?: Layer) {
    this.#ground = ground;
    this.#owner = owner;
    const place = spec.key.split(":")[0]!, { width, surface } = spec, enter = this.#take(spec);
    this.layer = openLayer(ground, owner, {
      kind: "dialog", partner,
      draw: layer => {
        if (!this.#pages.peek().length) enter(layer);
        const pages = this.#pages.value, top = pages.at(-1)!, below = pages.at(-2);
        const { title, heading, tools } = top.spec;
        return createElement(Dialog, {
          title, layer, place, width, news: top.news(), foot: top.foot(), heading: heading?.(top.form), tools: tools?.(top.form),
          back: below && { title: below.spec.title, onPress: () => { this.back(); } },
          pages: pages.map(({ spec, form, returns }) => ({ key: spec.key, returns, body: spec.draw(form) })),
        });
      },
      holds: go => this.#pages.peek().some(page => page.holds(go)),
      onClose: reason => { if (surface) ground.host.dialogSurface?.({ id: surface, open: false }); for (const matter of [...this.#pages.peek()].reverse()) matter.left(reason); },
    });
    const layer = this.layer;
    if (layer?.open && surface) ground.host.dialogSurface?.({ id: surface, open: true });
    layer?.life.on(layer.element, "keydown", event => {
      if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || composing(event)) return;
      event.preventDefault();
      void this.#pages.peek().at(-1)?.save();
    });
  }

  go<V extends Values>(spec: DialogSpec<V>) {
    const next = spec as unknown as DialogSpec<Values>, pages = this.#pages.peek(), at = pages.findIndex(matter => matter.spec.key === next.key), other = deskOf(this.#ground.host).get(next.key)?.pane;
    if (!this.layer?.open) return;
    if (at >= 0) { for (const matter of pages.slice(at + 1).reverse()) this.leave(matter, "closed"); return; }
    if (other) { other.layer?.focus(); return; }
    const top = pages.at(-1), active = this.layer.element.ownerDocument.activeElement as HTMLElement | null;
    if (top) top.returns = active && this.layer.element.contains(active) ? active : null;
    this.#take(next)(this.layer);
  }

  instead<V extends Values>(spec: DialogSpec<V>) {
    const top = this.#pages.peek().at(-1), other = deskOf(this.#ground.host).get(spec.key)?.pane;
    if (!this.layer?.open || !top) return;
    if (other) { other.layer?.focus(); return; }
    this.#take(spec as unknown as DialogSpec<Values>)(this.layer);
    this.#pages.value = this.#pages.peek().filter(matter => matter !== top);
    top.left("replaced");
  }

  back() {
    const pages = this.#pages.peek(), top = pages.at(-1);
    if (top && pages.length > 1 && !top.holds(() => { if (this.#pages.peek().at(-1) === top) this.back(); })) this.leave(top, "closed");
  }

  beside<V extends Values>(spec: DialogSpec<V>) {
    const { layer } = this, open = deskOf(this.#ground.host).get(spec.key)?.pane?.layer;
    if (!layer?.open) return;
    if (open?.open) open.focus();
    else if (this.#second?.layer?.open) this.#second.go(spec);
    else if (layer.partner || layer.hands.peek().form === "phone" || roomOf(this.#ground.win.peek()).width < PAGE_BELOW_PX) this.go(spec);
    else this.#second = new DialogWindow(this.#ground, this.#owner, spec as unknown as DialogSpec<Values>, layer);
  }

  /** Back to the matter before, or out of the window if this was the only one. */
  leave<V extends Values>(matter: Matter<V>, reason: Reason) {
    const pages = this.#pages.peek(), left = matter as unknown as Matter<Values>;
    if (pages.at(-1) !== left) return;
    if (pages.length === 1) { this.layer?.close(reason); return; }
    this.#pages.value = pages.slice(0, -1);
    left.left(reason);
  }

  /** Settles what is still said about the matter. It comes before the drawing: a tree that ends within one would end its signals. */
  #take(spec: DialogSpec<Values>): (layer: Layer) => void {
    const desk = deskOf(this.#ground.host), known = desk.get(spec.key), matter = known ?? new Matter(this.#ground, this.#owner, spec);
    untoast(this.#ground.host, `dialog:${spec.key}`);
    desk.set(spec.key, matter);
    return layer => {
      matter.enter(this.#ground, this.#owner, spec, this, layer, known !== undefined);
      this.#pages.value = [...this.#pages.peek(), matter];
    };
  }
}

/** Opens the dialog of one matter. However it closes, what was typed and not stored is still there next time. */
export function openDialog<V extends Values>(ground: Ground, owner: Life, spec: DialogSpec<V>): Layer | null {
  const open = deskOf(ground.host).get(spec.key)?.pane?.layer;
  if (open?.open) { open.focus(); return open; }
  return new DialogWindow(ground, owner, spec as unknown as DialogSpec<Values>).layer;
}

/** What an action or a line of a menu does that opens a dialog. It belongs to the view, so it stays when the button is drawn no longer. */
export function dialog<V extends Values>(spec: DialogSpec<V>): Opens {
  return Object.assign(({ ground }: From) => openDialog(ground, ground.view, spec), { opens: "dialog" } as const);
}
