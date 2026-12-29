import { Component, MarkdownRenderer, MarkdownView, Modal, Plugin, TFile, type App, type Editor } from "obsidian";
import { StateEffect, StateField } from "@codemirror/state";
import { signal } from "@preact/signals";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import {
  allowFieldCommand,
  picked,
  textCommands,
  Triggers,
  createField,
  Writings,
  type Base,
  type ComposerOptions,
  type Draft,
  type DraftKey,
  type DraftStore,
  type FieldHost,
  type FieldOptions,
  type FieldOptionsBase,
  type MergeThree,
  type Sending,
  type Sent,
  type Shape,
  type Shared,
  type Tick,
  type Ticked,
  type Trigger,
} from "../../../../src/ui/rich-field/index.ts";
import { OrbitComposer } from "../../../../src/ui/rich-field/composer.ts";
import { byOrbit } from "../../../../src/ui/rich-field/core.ts";
import { noteOf, OrbitField } from "../../../../src/ui/rich-field/field.ts";
import { look, lookAgain, type ObsidianEditor, type Owner } from "../../../../src/ui/rich-field/internals.ts";
import { lapsedOf, picksOf } from "../../../../src/ui/rich-field/picks.ts";
import { Shown } from "../../../../src/ui/rich-field/show.ts";
import { OrbitText } from "../../../../src/ui/rich-field/text.ts";
import type { FieldLanguage } from "../../../../src/ui/rich-field/words.ts";

export type Way = "today" | "note" | "same path" | "own path" | "ours";

interface Thing {
  readonly name: string;
  readonly kind: "person" | "agent" | "note" | "part";
  readonly inner?: readonly Thing[];
}

type Answer = "yes" | "no" | "throws" | "hangs";

export interface Held {
  readonly modal: Modal & { readonly isOpen: boolean };
  field: { text: string; focus(at?: "end" | number | { readonly x: number; readonly y: number }): void; el: HTMLElement; view?: EditorView; kind?: "native" | "plain"; insert?(text: string): void } | null;
  box?: OrbitComposer | OrbitText;
  readonly log: unknown[];
  readonly ticks: unknown[];
}

export interface OpenSpec extends Partial<Omit<ComposerOptions, "send" | "onEscape">> {
  readonly kind?: "field" | "composer" | "text";
  readonly language?: FieldLanguage;
  readonly title?: string;
  readonly width?: string;
  readonly height?: string;
  readonly fail?: string;
  readonly delay?: number;
  readonly escape?: boolean;
  readonly cancel?: boolean;
  readonly into?: string;
  readonly at?: number;
  readonly made?: string;
  readonly bare?: boolean;
  readonly tickable?: boolean;
}

const THINGS: readonly Thing[] = [
  { name: "陈一", kind: "person" },
  { name: "李文", kind: "person" },
  { name: "maint", kind: "person" },
  { name: "bob", kind: "person" },
  { name: "AlphainO", kind: "agent" },
  { name: "bob's AlphainO", kind: "agent" },
  { name: "Claude Code", kind: "agent" },
  {
    name: "印厂核对",
    kind: "note",
    inner: [
      {
        name: "第一节",
        kind: "part",
        inner: [
          { name: "数字先核对一遍。", kind: "part" },
          { name: "然后再改。", kind: "part" },
        ],
      },
      { name: "第二节", kind: "part" },
    ],
  },
];

const answerTrigger = (how: Answer): Promise<boolean> =>
  how === "hangs"
    ? new Promise(() => {})
    : how === "throws"
      ? Promise.reject(new Error("the agent is away"))
      : Promise.resolve(how === "yes");

const standInMergeThree: MergeThree = (base, mine, theirs) => {
  if (mine === theirs) return mine;
  if (mine === base) return theirs;
  if (theirs === base) return mine;
  const diffSpan = (a: string, b: string) => {
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let end = 0;
    while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) {
      end++;
    }
    return { from: start, to: a.length - end, insert: b.slice(start, b.length - end) };
  };
  const dm = diffSpan(base, mine);
  const dt = diffSpan(base, theirs);
  if (dm.to <= dt.from && (dm.to < dt.from || dm.from < dm.to || dt.from < dt.to)) {
    return base.slice(0, dm.from) + dm.insert + base.slice(dm.to, dt.from) + dt.insert + base.slice(dt.to);
  }
  if (dt.to <= dm.from && (dt.to < dm.from || dt.from < dt.to || dm.from < dm.to)) {
    return base.slice(0, dt.from) + dt.insert + base.slice(dt.to, dm.from) + dm.insert + base.slice(dm.to);
  }
  return null;
};

interface NodeFs {
  promises: {
    mkdir(p: string, opts?: { recursive?: boolean }): Promise<void>;
    readFile(p: string, enc: string): Promise<string>;
    readdir(p: string): Promise<string[]>;
    rename(from: string, to: string): Promise<void>;
    unlink(p: string): Promise<void>;
    open(p: string, flags: string): Promise<{ writeFile(data: string, enc: string): Promise<void>; sync(): Promise<void>; close(): Promise<void> }>;
  };
}

interface NodeCrypto {
  createHash(alg: string): { update(data: string): { digest(enc: string): string } };
}

class ElectronFileDraftStore implements DraftStore {
  readonly #dir: string;
  readonly #fs: NodeFs;
  readonly #crypto: NodeCrypto;

  constructor(dir: string, fsMod: NodeFs, cryptoMod: NodeCrypto) {
    this.#dir = dir;
    this.#fs = fsMod;
    this.#crypto = cryptoMod;
  }

  #fileFor(key: DraftKey): string {
    const hash = this.#crypto.createHash("sha256").update(JSON.stringify(key)).digest("hex").slice(0, 32);
    return `${this.#dir}/${hash}.json`;
  }

  async get(key: DraftKey): Promise<Draft | null> {
    try {
      const raw = await this.#fs.promises.readFile(this.#fileFor(key), "utf8");
      return JSON.parse(raw) as Draft;
    } catch (error) {
      if ((error as { code?: string })?.code === "ENOENT") return null;
      throw error;
    }
  }

  async put(draft: Draft): Promise<void> {
    await this.#fs.promises.mkdir(this.#dir, { recursive: true });
    const target = this.#fileFor(draft.key);
    const tmp = `${target}.${Math.random().toString(36).slice(2)}.tmp`;
    const handle = await this.#fs.promises.open(tmp, "w");
    try {
      await handle.writeFile(JSON.stringify(draft), "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await this.#fs.promises.rename(tmp, target);
  }

  async delete(key: DraftKey): Promise<void> {
    try {
      await this.#fs.promises.unlink(this.#fileFor(key));
    } catch (error) {
      if ((error as { code?: string })?.code !== "ENOENT") throw error;
    }
  }

  async list(): Promise<readonly Draft[]> {
    let names: string[];
    try {
      names = await this.#fs.promises.readdir(this.#dir);
    } catch (error) {
      if ((error as { code?: string })?.code === "ENOENT") return [];
      throw error;
    }
    const drafts: Draft[] = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      try {
        drafts.push(JSON.parse(await this.#fs.promises.readFile(`${this.#dir}/${name}`, "utf8")) as Draft);
      } catch {
        continue;
      }
    }
    return drafts;
  }
}

function createLabDraftStore(app: App): DraftStore {
  const req = (globalThis as unknown as { require?: (name: string) => unknown }).require;
  const basePath = (app.vault.adapter as unknown as { basePath?: string }).basePath;
  if (req && basePath) {
    const fsMod = req("node:fs") as NodeFs;
    const cryptoMod = req("node:crypto") as NodeCrypto;
    return new ElectronFileDraftStore(`${basePath}/.obsidian/orbit-lab-drafts`, fsMod, cryptoMod);
  }
  const map = new Map<string, Draft>();
  return {
    async get(key) {
      return map.get(JSON.stringify(key)) ?? null;
    },
    async put(draft) {
      map.set(JSON.stringify(draft.key), draft);
    },
    async delete(key) {
      map.delete(JSON.stringify(key));
    },
    async list() {
      return [...map.values()];
    },
  };
}

const under = StateEffect.define<{ readonly at: number; readonly el: HTMLElement } | { readonly gone: HTMLElement }>();

class Under extends WidgetType {
  readonly el: HTMLElement;
  constructor(el: HTMLElement) {
    super();
    this.el = el;
  }
  override eq(other: Under): boolean {
    return other.el === this.el;
  }
  toDOM(): HTMLElement {
    return this.el;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

const unders = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    let next = set.map(tr.changes);
    for (const { value } of tr.effects.filter(effect => effect.is(under))) {
      next =
        "gone" in value
          ? next.update({ filter: (_from, _to, each) => (each.spec.widget as Under).el !== value.gone })
          : next.update({
              add: [Decoration.widget({ widget: new Under(value.el), block: true, side: 1 }).range(value.at)],
            });
    }
    return next;
  },
  provide: field => EditorView.decorations.from(field),
});

class LabDialog extends Modal {
  readonly build: (dialog: LabDialog, component: Component) => void;
  readonly component = new Component();
  isOpen = false;
  constructor(app: App, build: LabDialog["build"]) {
    super(app);
    this.build = build;
  }
  override onOpen(): void {
    this.isOpen = true;
    this.component.load();
    this.build(this, this.component);
  }
  override onClose(): void {
    this.isOpen = false;
    this.component.unload();
  }
}

export default class RichFieldLab extends Plugin {
  held: Held[] = [];
  look = () => look(this.app).gone;
  lookAgain = () => lookAgain(this.app);
  shared!: Shared;
  triggers!: Triggers;
  answer: ((text: string, sending: Sending) => Sent | Promise<Sent> | void) | null = null;
  tickAnswer: ((tick: Tick, current: string) => Ticked | Promise<Ticked> | void) | null = null;
  before: Answer = "yes";
  hears: Answer = "yes";
  told: unknown[] = [];
  mention!: Trigger;
  readonly picksOf = picksOf;
  readonly lapsedOf = lapsedOf;
  readonly byOrbit = byOrbit;
  readonly allowFieldCommand = (reg: Parameters<typeof allowFieldCommand>[1]) => allowFieldCommand(this.app, reg);
  readonly createField = (parent: HTMLElement, options: FieldOptions) =>
    createField({ app: this.app, owner: this }, parent, options);
  readonly noteOf = (note?: string) => noteOf(this.app, note);

  override onload(): void {
    this.triggers = new Triggers(this.app);
    this.registerEditorSuggest(this.triggers);
    this.triggers.add(textCommands(this.app));
    const mention: Trigger<Thing> = {
      id: "mention.name",
      opens: "@",
      notAfter: /[A-Za-z0-9_@/\\.+-]/,
      blanks: true,
      now: "Ask now",
      find: ({ query, inside }) =>
        (inside.at(-1)?.inner ?? (inside.length ? [] : THINGS)).filter(({ name }) =>
          name.toLowerCase().includes(query.toLowerCase()),
        ),
      show: ({ name, kind }, row) => {
        row.createSpan({ text: name });
        if (kind === "agent") row.createEl("small", { text: " Agent" });
      },
      into: ({ inner }) => Boolean(inner),
      text: ({ name, kind }, { where, inside }) =>
        where === "note" && kind === "agent"
          ? undefined
          : `@${[...inside.map(each => each.name), name].join("/").replaceAll(" ", "-")} `,
      value: ({ name, kind }) => `${kind}:${name}`,
      chosen: ({ name, kind }, { asking: { where, inside }, at, pick, now }) => {
        this.told.push(["chosen", name, { where, inside: inside.length, now, pick: pick?.value }]);
        if (where === "note" && kind === "agent") {
          this.open({ kind: "composer", into: "note", at, enter: "send", draft: ["mention", String(at)] });
        }
      },
      strip: (picks, line, change) => {
        const chinese = (line.closest<HTMLElement>(".orbit-lab-body[lang]")?.lang ?? line.ownerDocument.defaultView?.localStorage?.getItem("language")) === "zh";
        const names = picks.map(({ value }) => value.split(/[:/]/));
        line.createSpan({
          text: chinese
            ? names.map(([kind, name]) => `${kind === "agent" ? "询问" : "告诉"} ${name}`).join(" · ")
            : `Asks ${picks.map(({ value }) => value).join(", ")}`,
        });
        if (!chinese) {
          for (const { id, value } of picks) {
            if (value.startsWith("agent:") && !value.includes("/")) {
              line.createEl("button", { text: "Opus" }).addEventListener("click", () => change(id, `${value}/opus`));
            }
          }
        }
      },
      before: ({ picks, key, action }, signal) => {
        this.told.push(["before", picks.map(({ value }) => value).join(), key, action]);
        signal.addEventListener("abort", () => this.told.push(["before is over"]));
        return answerTrigger(this.before);
      },
      sent: async ({ picks, key, action, text }, made) => {
        this.told.push(["sent", picks.map(({ value }) => value).join(), key, action, made, text]);
        await answerTrigger(this.hears);
      },
    };
    this.triggers.add(mention);
    this.mention = mention as Trigger;
    this.registerEditorExtension([picked, unders]);
    this.shared = {
      triggers: this.triggers.all,
      writings: new Writings(createLabDraftStore(this.app), {
        now: () => Date.now(),
        after(ms, run) {
          const h = setTimeout(run, ms);
          return () => clearTimeout(h);
        },
      }),
      merge: standInMergeThree,
    };
    this.registerEvent(
      this.app.workspace.on("quit", tasks => {
        tasks.addPromise(this.shared.writings.flush());
      }),
    );
    Object.assign(globalThis, { __lab: this });
  }

  override onunload(): void {
    for (const entry of this.held) entry.modal.close();
    this.held.length = 0;
  }

  show(
    parent: HTMLElement,
    text: string,
    note = "",
    options: { readonly shape?: Shape; readonly external?: boolean; readonly onTick?: (tick: Tick) => Promise<Ticked> } = {},
  ): Shown {
    return this.addChild(
      new Shown(this.app, parent, {
        text,
        ...(options.shape ? { shape: options.shape } : {}),
        note: options.external ? () => "" : noteOf(this.app, note),
        ...(options.external && { external: true }),
        ...(options.onTick ? { onTick: options.onTick } : {}),
      }),
    );
  }

  shownLine(parent: HTMLElement, text: string, note = ""): Shown {
    return this.show(parent, text, note, { shape: "line" });
  }

  fieldIn(parent: HTMLElement, text: string, note = "", shape: Shape = "short"): OrbitField {
    return this.addChild(
      new OrbitField(
        { app: this.app },
        parent,
        { label: "Measured", text, note, shape, onSubmit: () => {} },
        { triggers: this.triggers.all },
      ),
    );
  }

  open(spec: OpenSpec = {}): number {
    const {
      kind = "field",
      language,
      title = "A field",
      width,
      height,
      fail,
      delay = 0,
      escape,
      cancel,
      into,
      at: line = 0,
      made: madeId,
      bare,
      tickable = false,
      ...options
    } = spec;
    const log: unknown[] = [];
    const ticks: unknown[] = [];
    const at = this.held.length;
    let rev = Number(options.base?.revision ?? "1");
    let currentText = options.base?.text ?? options.text ?? "";

    const build = (parent: HTMLElement, owner: Component): OrbitField | OrbitComposer | OrbitText => {
      const host: FieldHost = { app: this.app, owner, ...language && { language: signal(language) } };
      const baseCommon: FieldOptionsBase & { readonly shape?: Shape; readonly enter?: "line" | "send" } = {
        label: title,
        ...options,
      };
      if (kind === "field") {
        const fieldOptions: FieldOptions = {
          ...baseCommon,
          onSubmit: () => {
            log.push("submit");
          },
          ...(escape
            ? {
                onEscape: () => {
                  log.push("escape");
                },
              }
            : {}),
        };
        return owner.addChild(new OrbitField(host, parent, fieldOptions, { triggers: this.shared.triggers }));
      }
      const common = baseCommon;
      if (kind === "text") {
        const textBase: Base = options.base ?? { text: options.text ?? "", revision: "1" };
        currentText = textBase.text;
        return owner.addChild(
          new OrbitText(
            host,
            parent,
            {
              ...common,
              draft: options.draft ?? ["lab", String(at)],
              base: textBase,
              send: async (text, sending): Promise<Sent> => {
                log.push({ text, ...sending });
                if (delay > 0) await new Promise(resolve => globalThis.setTimeout(resolve, delay));
                const custom = await this.answer?.(text, sending);
                if (custom) return custom;
                if (fail) return { failed: fail };
                rev += 1;
                currentText = text;
                return { done: true, base: { text, revision: String(rev) }, ...(madeId ? { made: madeId } : {}) };
              },
              ...(tickable
                ? {
                    onTick: async (tick: Tick): Promise<Ticked> => {
                      ticks.push({
                        line: tick.line,
                        words: tick.words,
                        checked: tick.checked,
                        eventType: tick.event.type,
                      });
                      if (delay > 0) await new Promise(resolve => globalThis.setTimeout(resolve, delay));
                      const custom = await this.tickAnswer?.(tick, currentText);
                      if (custom) return custom;
                      if (fail) return { failed: fail };
                      const rows = currentText.split("\n");
                      const row = rows[tick.line];
                      if (row === undefined || !row.includes(tick.words)) {
                        return { failed: "Line changed" };
                      }
                      rows[tick.line] = row.replace(/\[[^\]]\]/, tick.checked ? "[x]" : "[ ]");
                      currentText = rows.join("\n");
                      rev += 1;
                      return { done: true, base: { text: currentText, revision: String(rev) } };
                    },
                  }
                : {}),
            },
            this.shared,
          ),
        );
      }
      const send = async (text: string, sending: Sending): Promise<Sent> => {
        log.push({ text, ...sending });
        if (delay > 0) await new Promise(resolve => globalThis.setTimeout(resolve, delay));
        const custom = await this.answer?.(text, sending);
        if (custom) return custom;
        if (fail) throw new Error(fail);
        return { done: true, ...(madeId ? { made: madeId } : {}) };
      };
      const writing: ComposerOptions = {
        ...common,
        ...options,
        ...(cancel
          ? {
              onCancel: () => {
                log.push("cancel");
              },
            }
          : {}),
        draft: options.draft ?? ["lab", String(at)],
        send,
      };
      return owner.addChild(new OrbitComposer(host, parent, writing, this.shared));
    };

    let made!: OrbitField | OrbitComposer | OrbitText;
    const modal = new LabDialog(this.app, (dialog, component) => {
      dialog.titleEl.setText(title);
      if (width) dialog.modalEl.style.width = width;
      if (height) dialog.modalEl.style.height = height;
      dialog.contentEl.addClass("orbit-lab-body");
      if (language) dialog.contentEl.lang = language;
      if (!bare) dialog.contentEl.createEl("input", { type: "text", cls: "before" });
      made = build(dialog.contentEl, component);
      if (!bare) dialog.contentEl.createEl("button", { text: "After", cls: "after" });
    });

    const place =
      into === "popout"
        ? this.app.workspace.openPopoutLeaf().view.containerEl.createDiv()
        : into === "note"
          ? this.below(line, modal)
          : into
            ? modal.containerEl.ownerDocument.querySelector<HTMLElement>(into)
            : null;
    if (place) {
      const owner = this.addChild(new Component());
      made = build(place, owner);
      const originalClose = modal.close;
      modal.close = () => {
        this.removeChild(owner);
        if (into === "note") originalClose.call(modal);
      };
    } else {
      modal.open();
    }

    const box = made instanceof OrbitField ? undefined : made;
    const held: Held = {
      modal,
      get field() {
        return made instanceof OrbitField ? made : made.field;
      },
      ...(box ? { box } : {}),
      log,
      ticks,
    };
    this.held.push(held);
    return at;
  }

  below(at: number, modal: Modal): HTMLElement {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView)!;
    const cm = (view.editor as Editor & { cm: EditorView }).cm;
    const doc = view.containerEl.ownerDocument;
    const el = doc.createElement("div");
    el.className = "lab-under";
    cm.dispatch({ effects: under.of({ at: cm.state.doc.lineAt(Math.min(at, cm.state.doc.length)).to, el }) });
    modal.close = () => {
      cm.dispatch({ effects: under.of({ gone: el }) });
    };
    return el;
  }

  raw(way: Exclude<Way, "ours">, place: string, text = ""): number {
    const { app } = this;
    const real = app.vault.getFileByPath(place);
    const other = (filePath: string): TFile =>
      Object.assign(
        new (TFile as unknown as new (vault: App["vault"], path: string) => TFile)(app.vault, filePath),
        { parent: real?.parent ?? null, stat: real?.stat ?? null },
      );
    const file =
      way === "today"
        ? null
        : way === "note"
          ? real
          : way === "same path"
            ? other(place)
            : other(place.replace(/\.md$/, " (comment).md"));
    let heldField!: NonNullable<Held["field"]>;
    const modal = new LabDialog(app, (dialog, component) => {
      const { Base } = look(app);
      if (!Base) throw new Error("No editor class");
      class Raw extends Base {
        override onunload(): void {
          super.onunload();
          this.destroy();
        }
      }
      dialog.titleEl.setText(way);
      const el = dialog.contentEl.createDiv({ cls: "orbit-field", attr: { "data-shape": "short" } });
      const nothing = (): void => {};
      const owner = {
        app,
        file,
        path: way === "today" ? place : (file?.path ?? ""),
        hoverPopover: null,
        scroll: 0,
        editor: undefined,
        editMode: undefined,
        getMode: () => "source",
        getHoverSource: () => "editor",
        showSearch: nothing,
        toggleMode: nothing,
        syncScroll: nothing,
        onMarkdownScroll: nothing,
        onMarkdownFold: nothing,
        applyScope: nothing,
      } as unknown as Owner;
      const editor: ObsidianEditor = component.addChild(new Raw(app, el, owner));
      owner.editor = editor.editor;
      owner.editMode = editor;
      editor.sourceMode = false;
      editor.set(text, true);
      heldField = {
        el,
        focus: () => editor.focus(),
        get text() {
          return editor.cm.state.doc.toString();
        },
        set text(value: string) {
          editor.set(value);
        },
      };
    });
    modal.open();
    return this.held.push({ modal, field: heldField, log: [], ticks: [] }) - 1;
  }

  slow(ms: number): () => void {
    const { render } = MarkdownRenderer;
    MarkdownRenderer.render = async (...args) => {
      await new Promise(resolve => globalThis.setTimeout(resolve, ms));
      return render.apply(MarkdownRenderer, args);
    };
    return () => {
      MarkdownRenderer.render = render;
    };
  }

  close(at: number): void {
    this.held[at]?.modal.close();
  }
}
