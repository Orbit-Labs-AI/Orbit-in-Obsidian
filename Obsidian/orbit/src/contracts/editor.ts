import {
  collection,
  command,
  contract,
  day,
  flag,
  list,
  long,
  maybe,
  moment,
  one,
  operation,
  orNull,
  point,
  service,
  shape,
  signal,
  text,
  whole,
  writes,
} from "../kernel/index.ts";
import type { Name, Pane } from "../kernel/index.ts";

export type FieldShape = "line" | "short" | "long";
export type TriggerWhere = "note" | "orbit-fence" | FieldShape;
export type DraftKey = readonly [module: string, ...rest: string[]];
export type SendingQuestion = "none" | "agreed" | "skipped";
export type SettleResult = "saved" | "kept" | "only here";
export type PicksChangeReason = "picked" | "edited" | "restored" | "closed";
export type NotePaneId = string;
export type NoteViewMode = "live" | "source";
export type NoteMarkMode = NoteViewMode | "reading";
export type NoteMarkKind = "inline" | "line" | "block";
export type NoteMarkTone = "accent" | "muted" | "warn" | "chip" | "resolved" | "active";

export interface PickedItem {
  readonly id: string;
  readonly trigger: string;
  readonly value: string;
  readonly text: string;
  readonly from: number;
  readonly to: number;
}

export interface DraftBase {
  readonly text: string;
  readonly revision: string;
}

export interface DraftRecord {
  readonly key: DraftKey;
  readonly text: string;
  readonly picks?: readonly PickedItem[];
  readonly lapsed?: readonly PickedItem[];
  readonly at: string;
  readonly base?: DraftBase;
  readonly sending?: string;
  readonly question?: SendingQuestion;
}

export interface ActionButton {
  readonly label: string;
  readonly primary?: boolean;
  readonly disabled?: boolean;
  readonly icon?: string;
  readonly ariaLabel?: string;
  readonly onClick: () => void;
}

export interface FieldFrameIds {
  readonly control: string;
  readonly label: string;
  readonly note: string;
  readonly locked: string;
  readonly problem: string;
}

export interface FieldFrameStatus {
  readonly tone: "info" | "warn" | "error";
  readonly message: string;
  readonly actions?: readonly ActionButton[];
  readonly theirs?: string;
}

export interface FieldFrame {
  readonly ids?: Partial<FieldFrameIds>;
  readonly barParent?: HTMLElement;
  onStatus?(status: FieldFrameStatus | null): boolean | void;
}

export interface FieldOptionsBase {
  readonly text?: string;
  readonly label: string;
  readonly hint?: string;
  readonly note?: string | (() => string);
  readonly onInput?: () => void;
  readonly onPicks?: (picks: readonly PickedItem[], why: PicksChangeReason) => void;
  readonly onEscape?: () => void;
  readonly frame?: FieldFrame;
}

export type FieldOptions =
  | (FieldOptionsBase & {
      readonly shape?: FieldShape;
      readonly enter?: "line" | "send";
      readonly onSubmit: () => void;
    })
  | (FieldOptionsBase & {
      readonly shape?: "short" | "long";
      readonly enter?: "line";
      readonly onSubmit?: () => void;
    });

export type Sending =
  | {
      readonly key: string;
      readonly picks: readonly PickedItem[];
      readonly lapsed: readonly PickedItem[];
      readonly base: DraftBase | undefined;
      readonly action: string;
      readonly question: "none" | "agreed";
    }
  | {
      readonly key: string;
      readonly picks: readonly [];
      readonly lapsed: readonly [];
      readonly base: DraftBase | undefined;
      readonly action: string;
      readonly question: "skipped";
    };

export type Sent =
  | { readonly done: true; readonly base?: DraftBase; readonly made?: string }
  | { readonly failed: string }
  | { readonly changed: DraftBase };

export interface FurtherAction {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
}

export interface WritingOptions extends Omit<FieldOptionsBase, "onInput"> {
  readonly shape?: FieldShape;
  readonly enter?: "line" | "send";
  readonly draft: DraftKey;
  readonly asksAgents?: boolean;
  readonly base?: DraftBase;
  readonly send: (text: string, sending: Sending) => Promise<Sent>;
}

export interface ComposerOptions extends WritingOptions {
  readonly sendLabel?: string;
  readonly sendEmpty?: string;
  readonly more?: readonly FurtherAction[];
  readonly onCancel?: () => void;
  readonly withoutAsking?: boolean;
}

export interface Tick {
  readonly line: number;
  readonly words: string;
  readonly checked: boolean;
  readonly event: Event;
}

export type Ticked =
  | { readonly done: true; readonly base?: DraftBase; readonly text?: string }
  | { readonly failed: string };

export interface TextOptions extends WritingOptions {
  readonly base: DraftBase;
  readonly onTick?: (tick: Tick) => Promise<Ticked>;
}

export interface ShowOptions extends Pick<FieldOptions, "shape" | "note"> {
  readonly external?: boolean;
  readonly text: string;
  readonly onTick?: (tick: Tick) => Promise<Ticked>;
}

export interface FieldLife {
  readonly ended?: boolean;
  own(end: () => void): () => void;
}

export interface ShownHandle {
  unload(): void;
}

export interface MarkdownHandle extends ShownHandle {
  /** Shows other Markdown in the same place; the old one stays until the new one is drawn. */
  update(text: string): Promise<void>;
}

export interface FieldHandle extends ShownHandle {
  readonly el: HTMLElement;
  text: string;
  readonly empty: boolean;
  readonly composing: boolean;
  locked: boolean;
  readonly kind: "native" | "plain";
  focus(at?: "end" | number | { readonly x: number; readonly y: number }): void;
  insert(text: string): void;
}

export interface ComposerHandle extends ShownHandle {
  readonly field: FieldHandle;
  readonly state: "empty" | "draft" | "asking" | "sending" | "failed" | "changed";
  send(action?: string): Promise<void>;
  discard(): Promise<void>;
  changed(base: DraftBase): void;
  settle(): Promise<SettleResult>;
  /** While what was sent is at work, the button of an empty field ends it; words that are written meanwhile can be sent as always. Null: nothing is at work. */
  atWork(end: AtWork | null): void;
}
export interface AtWork { readonly label: string; stop(): void }

export interface TextHandle extends ShownHandle {
  readonly el: HTMLElement;
  readonly field: FieldHandle | null;
  edit(at?: { readonly x: number; readonly y: number }): FieldHandle;
  changed(base: DraftBase): void;
  settle(): Promise<SettleResult>;
}

export interface BoundFields {
  field(parent: HTMLElement, options: FieldOptions): FieldHandle;
  composer(parent: HTMLElement, options: ComposerOptions): ComposerHandle;
  text(parent: HTMLElement, options: TextOptions): TextHandle;
  show(parent: HTMLElement, options: ShowOptions): MarkdownHandle;
}

export type FieldsService = (life: FieldLife) => BoundFields;

export interface TriggerAsking<T = unknown> {
  readonly query: string;
  readonly fence?: string;
  readonly note: string;
  readonly where: TriggerWhere;
  readonly sends: boolean;
  readonly asksAgents?: boolean;
  readonly inside: readonly T[];
  readonly signal: AbortSignal;
}

export interface TriggerChoice<T = unknown> {
  readonly asking: TriggerAsking<T>;
  readonly pane: Pane;
  readonly at: number;
  readonly pick?: PickedItem;
  readonly now: boolean;
}

export interface TriggerAsked {
  readonly picks: readonly PickedItem[];
  readonly text: string;
  readonly note: string;
  readonly key: string;
  readonly action: string;
  readonly at: string;
}

export type TriggerFound<T = unknown> =
  | readonly T[]
  | Promise<readonly T[]>
  | {
      readonly items: readonly T[];
      readonly more: Promise<readonly T[]> | AsyncIterable<readonly T[]>;
    };

export interface NoteSpan {
  readonly from: number;
  readonly to: number;
}

export interface NoteParagraph {
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

export interface PicksUpdate {
  readonly where: TriggerWhere;
  readonly note: string;
  readonly pane: NotePaneId;
  readonly picks: readonly PickedItem[];
  readonly why: PicksChangeReason;
  refresh(): void;
}

export interface NotePickAction {
  /** Empty: its button stands elsewhere, and here only Mod+Enter does it. */
  readonly label: string;
  readonly ariaLabel?: string;
  readonly icon?: string;
  readonly title?: string;
}

export interface NotePickQuery {
  readonly note: string;
  readonly pane: NotePaneId;
  readonly pick: PickedItem;
  readonly paragraph: NoteParagraph;
  text(): string;
}

export interface NotePickRun {
  readonly note: string;
  readonly pane: NotePaneId;
  readonly paragraph: NoteParagraph;
  readonly picks: readonly PickedItem[];
  readonly pick?: PickedItem;
  readonly how: "button" | "key";
  readonly at: number;
  readonly event: Event;
  readonly target?: HTMLElement;
  readonly rect?: DOMRect;
  text(): string;
  refresh(): void;
}

export interface TriggerData {
  readonly opens: string;
  readonly blanks?: boolean;
  readonly where?: readonly TriggerWhere[];
  readonly order?: number;
}

export interface StripNow {
  readonly text: string;
  readonly picks: readonly PickedItem[];
  readonly lapsed: readonly PickedItem[];
}

export interface TriggerCode<T = unknown> {
  readonly notAfter?: RegExp;
  readonly now?: Name;
  find(asking: TriggerAsking<T>): TriggerFound<T>;
  show(item: T, row: HTMLElement): void;
  into?(item: T): boolean;
  text(item: T, asking: TriggerAsking<T>): string | undefined;
  value?(item: T): string | undefined;
  chosen?(item: T, choice: TriggerChoice<T>): void;
  going?(now: StripNow): string;
  onPicks?(update: PicksUpdate): void;
  waiting?(query: NotePickQuery): NotePickAction | null | undefined;
  act?(run: NotePickRun): void | Promise<void>;
  strip?(picks: readonly PickedItem[], line: HTMLElement, change: (id: string, value: string) => void, now: StripNow): void;
  before?(asked: TriggerAsked, signal: AbortSignal): Promise<boolean>;
  sent?(asked: TriggerAsked, made: string | undefined): void | Promise<void>;
}

export interface NoteMarkBadge {
  readonly text?: string;
  readonly icon?: string;
  readonly label?: string;
  readonly tone?: NoteMarkTone;
}

export interface NoteMark {
  readonly id: string;
  readonly from: number;
  readonly to: number;
  readonly kind?: NoteMarkKind;
  readonly tone?: NoteMarkTone;
  readonly className?: string;
  readonly label?: string;
  readonly title?: string;
  readonly attrs?: Readonly<Record<string, string>>;
  readonly badge?: NoteMarkBadge;
  readonly data?: unknown;
}

export interface NoteMarkClick {
  readonly mark: NoteMark;
  readonly note: string;
  readonly pane: NotePaneId;
  readonly mode: NoteMarkMode;
  readonly event: Event;
  readonly target: HTMLElement;
  readonly rect: DOMRect;
}

export interface NoteEditStep {
  readonly origin?: "editor" | "disk";
  mapPos(at: number, side?: number): number;
  readonly invertedDesc: NoteEditStep;
}

export interface NoteMarkHost {
  readonly note: string;
  readonly pane: NotePaneId;
  readonly mode: NoteMarkMode;
  readonly length: number;
  readonly version: symbol;
  set(marks: readonly NoteMark[], version: symbol): boolean;
  slice(from: number, to: number): string;
  visible(): readonly NoteSpan[];
  /** Null as long as nothing of the mark is on the page: far from the screen only as much is drawn as Obsidian needs. */
  rectOf(id: string): DOMRect | null;
  scrollTo(from: number, to?: number): void;
  onViewport(listener: () => void): () => void;
  /** A disk update can be a patch of any size. Its mapped positions are not evidence of a local edit. */
  onChange(listener: (changed: readonly NoteSpan[], step: NoteEditStep | undefined) => void): () => void;
}

export interface NoteMarksData {
  readonly order?: number;
  readonly modes?: readonly NoteMarkMode[];
}

export interface NoteMarksCode {
  rendered?(root: HTMLElement, reading: boolean): void;
  watch(host: NoteMarkHost): () => void;
  onClick?(innermostListeningMark: NoteMarkClick): void;
  onHover?(click: NoteMarkClick | null): void;
}

export interface NotePanelContext {
  readonly id: string;
  readonly note: string;
  readonly pane: NotePaneId;
  readonly paragraph: NoteParagraph;
  readonly life: FieldLife;
  close(): void;
}

export interface NotePanelSpec {
  readonly id: string;
  readonly at: number;
  readonly pickId?: string;
  readonly key?: string;
  readonly label?: string;
  /** A sign at the end of the line instead of lines below the paragraph: nothing comes between it and the next one. */
  readonly beside?: true;
  render(el: HTMLElement, context: NotePanelContext): (() => void) | void;
}

export interface NotePanelHost {
  readonly note: string;
  readonly pane: NotePaneId;
  readonly mode: NoteViewMode;
  readonly text?: () => string;
  set(panels: readonly NotePanelSpec[]): void;
}

export interface NotePanelsData {
  readonly order?: number;
}

export interface NotePanelsCode {
  watch(host: NotePanelHost): () => void;
}

export interface ContributedTrigger {
  readonly id: string;
  readonly data: TriggerData;
  readonly code: TriggerCode;
}

export interface ContributedNoteMarks {
  readonly id: string;
  readonly data: NoteMarksData;
  readonly code: NoteMarksCode;
}

export interface ContributedNotePanels {
  readonly id: string;
  readonly data: NotePanelsData;
  readonly code: NotePanelsCode;
}

export interface EditorDraftPort {
  get(key: DraftKey): Promise<DraftRecord | undefined>;
  put(draft: DraftRecord): Promise<void>;
  delete(key: DraftKey): Promise<void>;
  list(): Promise<readonly DraftRecord[]>;
}

export interface EditorClockPort {
  now(): number;
  after(ms: number, run: () => void): () => void;
}

export interface EditorRuntimePort {
  readonly moduleOf: (id: string) => string | undefined;
  readonly store: EditorDraftPort;
  readonly clock: EditorClockPort;
  readonly triggers: () => readonly ContributedTrigger[];
  readonly noteMarks?: () => readonly ContributedNoteMarks[];
  readonly notePanels?: () => readonly ContributedNotePanels[];
  readonly language: () => "zh" | "en";
  readonly actor: () => { readonly id: string; readonly name: string };
}

export interface EditorHostStatus {
  readonly mode: "native" | "plain";
  readonly missing: readonly string[];
  readonly openFields: number;
}

export interface EditorMountedHost {
  fault?(id: string, method: string, error: unknown): void;
  readonly fields: FieldsService;
  syncTriggers(): void;
  syncNoteMarks?(): void;
  syncNotePanels?(): void;
  focusPanel?(): boolean;
  flush(): Promise<void>;
  isOpen(key: DraftKey): boolean;
  status(): EditorHostStatus;
  dispose(): void;
}

export interface EditorHostBridge {
  mount(runtime: EditorRuntimePort): EditorMountedHost;
}

export const fields = service<FieldsService>("editor.fields", {
  zh: "编辑器服务未启用，无法打开文本编辑框。",
  en: "The editor service is unavailable; text fields cannot open.",
});

export const editorHost = service<EditorHostBridge>(
  "editor.host",
  {
    zh: "当前环境缺少文本编辑宿主。",
    en: "No editor host is available in this environment.",
  },
  ["editor"],
);

const pickedSchema = shape(
  {
    id: text(80, { zh: "选取编号", en: "Pick ID" }),
    trigger: text(80, { zh: "触发器编号", en: "Trigger ID" }),
    value: text(2_400, { zh: "选中的值", en: "Selected value" }),
    text: text(1_000, { zh: "插入正文中的文字", en: "Inserted text" }),
    from: whole(0, 200_000, { zh: "起始字符偏移", en: "Start offset" }),
    to: whole(0, 200_000, { zh: "结束字符偏移", en: "End offset" }),
  },
  { zh: "从列表主动选取的条目", en: "Entry explicitly picked from a trigger menu" },
);

const baseSchema = shape(
  {
    text: text(200_000, { zh: "开始编辑时的原文", en: "Original text when editing began" }),
    revision: text(1_600, { zh: "开始编辑时的版本标记", en: "Revision marker when editing began" }),
  },
  { zh: "编辑基准", en: "Editing base" },
);

const questionSchema = one(
  {
    none: { zh: "无需确认", en: "No confirmation needed" },
    agreed: { zh: "已同意唤醒", en: "Confirmed to wake" },
    skipped: { zh: "不唤醒直接发送", en: "Send without waking" },
  },
  { zh: "发送前确认结果", en: "Pre-send confirmation outcome" },
);

export const DRAFTS_KEPT = 200;

export const drafts = collection({
  id: "editor.drafts",
  feature: "editor.composer",
  name: { zh: "未发送草稿", en: "Unsent drafts" },
  place: "device",
  most: DRAFTS_KEPT,
  key: { key: text(240, { zh: "草稿键", en: "Draft key" }) },
  shownAs: "preview",
  fields: {
    module: text(60, { zh: "所属模块", en: "Owning module" }),
    parts: list(text(500, { zh: "草稿键分段", en: "Draft key segment" }), 16, {
      zh: "草稿键分段列表",
      en: "Draft key segments",
    }),
    preview: text(240, { zh: "草稿摘要", en: "Draft preview" }),
    text: long(200_000, { zh: "草稿正文", en: "Draft body" }),
    picks: list(pickedSchema, 200, { zh: "草稿中的主动选取条目", en: "Explicit picks inside the draft" }),
    lapsed: maybe(list(pickedSchema, 200, { zh: "草稿中已失效的主动选取条目", en: "Lapsed picks inside the draft" })),
    base: maybe(baseSchema),
    sending: maybe(text(120, { zh: "发送中的幂等键", en: "Idempotency key of an in-flight send" })),
    question: maybe(questionSchema),
    at: maybe(moment({ zh: "最后编辑时间", en: "Last edit time" })),
    idle: maybe(shape({
      days: whole(1, 100_000, { zh: "关闭后使用 Orbit 的天数", en: "Days of use since it was last changed" }),
      on: day({ zh: "最近计入的一天", en: "The last day counted" }),
    })),
  },
});

export const draftChanged = signal<{
  readonly draft: string;
  readonly module: string;
  readonly kind: "saved" | "deleted";
}>({
  id: "editor.draft-changed",
  feature: "editor.composer",
  name: { zh: "草稿已更新", en: "Draft updated" },
});

export interface DraftPlaceData {
  readonly module: string;
  readonly order?: number;
}

export interface DraftPlaceCode {
  name?(parts: DraftKey): { readonly zh: string; readonly en: string } | string | undefined;
  open(parts: DraftKey): boolean | void | Promise<boolean | void>;
}

export interface ContributedDraftPlace {
  readonly id: string;
  readonly data: DraftPlaceData;
  readonly code: DraftPlaceCode;
}

export const draftPlaces = point<DraftPlaceData, DraftPlaceCode>({
  id: "editor.draft-place",
  feature: "editor.find-drafts",
  name: { zh: "草稿归属位置", en: "Draft destination" },
  eager: true,
});

export const triggers = point<TriggerData, TriggerCode>({
  id: "editor.trigger",
  feature: "editor.insert-menu",
  name: { zh: "输入触发菜单", en: "Typing trigger menu" },
  eager: true,
});

export const noteMarks = point<NoteMarksData, NoteMarksCode>({
  id: "editor.note-marks",
  feature: "editor.live-field",
  name: { zh: "笔记正文标记", en: "Marks in an open note" },
  eager: true,
});

export const notePanels = point<NotePanelsData, NotePanelsCode>({
  id: "editor.note-panels",
  feature: "editor.live-field",
  name: { zh: "笔记段落下方浮层", en: "Panels below a paragraph in a note" },
  eager: true,
});

export const deleteDraft = operation({
  id: "editor.delete-draft",
  feature: "editor.find-drafts",
  does: "write",
  silent: true,
  agent: "asks",
  name: { zh: "删除未发送草稿", en: "Delete unsent draft" },
  what: { zh: "删除保存在这台设备上的指定未发送草稿。", en: "Delete a named unsent draft kept on this device." },
  input: shape({
    draft: text(240, { zh: "要删除的草稿键", en: "Draft key to delete" }),
  }),
  writes: [writes(drafts, { delete: true })],
  says: ({ draft }, language, nameOf) =>
    language === "zh" ? `删除草稿“${nameOf(draft)}”` : `Delete draft "${nameOf(draft)}"`,
  refuses: {
    missing: { zh: "这条草稿已不存在。", en: "That draft does not exist." },
  },
  example: {
    input: { draft: "comment:thread-1" },
  },
});

export const openDrafts = operation({
  id: "editor.open-drafts",
  feature: "editor.find-drafts",
  does: "read",
  agent: "may",
  name: { zh: "打开未发送草稿", en: "Open unsent drafts" },
  what: {
    zh: "打开这台设备的未发送草稿弹窗，查看草稿内容、回到原处继续写，或直接删除并支持撤销。",
    en: "Open the local unsent drafts dialog to continue writing where they belong or delete immediately with Undo.",
  },
  input: shape({
    module: maybe(text(60, { zh: "按所属模块筛选", en: "Filter by owning module" })),
  }),
  output: shape({
    shown: one({
      here: { zh: "已显示", en: "Shown" },
      offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" },
      headless: { zh: "无界面", en: "No screen" },
    }),
  }),
  example: {
    input: {},
  },
});

export const listDrafts = operation({
  id: "editor.list-drafts",
  feature: "editor.find-drafts",
  does: "read",
  agent: "may",
  name: { zh: "列出未发送草稿", en: "List unsent drafts" },
  what: { zh: "列出这台设备上尚未发送的草稿摘要，可按模块筛选。", en: "List unsent drafts kept on this device, optionally filtered by module." },
  input: shape({
    module: maybe(text(60, { zh: "按所属模块筛选", en: "Filter by owning module" })),
    limit: maybe(whole(1, 200, { zh: "最多返回的条数", en: "Maximum drafts to return" })),
  }),
  output: shape({
    drafts: list(
      shape({
        key: text(240, { zh: "草稿键", en: "Draft key" }),
        module: text(60, { zh: "所属模块", en: "Owning module" }),
        preview: text(240, { zh: "草稿摘要", en: "Draft preview" }),
        length: whole(0, 200_000, { zh: "草稿字数", en: "Draft length in characters" }),
        updatedAt: maybe(moment({ zh: "最后编辑时间（如已知）", en: "Last edit time, if known" })),
        sending: orNull(text(120, { zh: "正在发送的请求键", en: "In-flight send key" })),
      }),
      200,
      { zh: "草稿列表", en: "Draft entries" },
    ),
  }),
  example: {
    input: { limit: 20 },
  },
});

export const setDraft = operation({
  id: "editor.set-draft",
  feature: "editor.composer",
  does: "write",
  silent: true,
  agent: "may",
  with: [deleteDraft],
  name: { zh: "保存草稿", en: "Save draft" },
  what: { zh: "把撰写框中的未发送文字、主动选取和基准状态保存到这台设备。", en: "Save unsent composer text, explicit picks and editing base on this device." },
  input: shape({
    draft: text(240, { zh: "草稿键", en: "Draft key" }),
    replace: maybe(text(240, { zh: "仅在已满时替换的最久未编辑且已关闭的草稿键", en: "Oldest closed draft to replace only at capacity" })),
    module: text(60, { zh: "所属模块", en: "Owning module" }),
    parts: maybe(list(text(500, { zh: "草稿键分段", en: "Draft key segment" }), 16)),
    preview: text(240, { zh: "草稿摘要", en: "Draft preview" }),
    text: text(200_000, { zh: "草稿正文", en: "Draft text" }),
    picks: maybe(list(pickedSchema, 200, { zh: "主动选取列表", en: "Explicit picks" })),
    lapsed: maybe(list(pickedSchema, 200, { zh: "已失效的主动选取列表", en: "Lapsed picks" })),
    base: maybe(orNull(baseSchema)),
    sending: maybe(orNull(text(120, { zh: "发送幂等键", en: "Send idempotency key" }))),
    question: maybe(orNull(questionSchema)),
    at: maybe(moment({ zh: "最后编辑时间", en: "Last edit time" })),
  }),
  writes: [
    writes(drafts, {
      create: true,
      fields: ["module", "parts", "preview", "text", "picks", "lapsed", "base", "sending", "question", "at", "idle"],
    }),
  ],
  refuses: {
    full: {
      zh: "这台设备上的草稿已经存满。",
      en: "This device can't keep more drafts.",
    },
  },
  example: {
    input: {
      draft: "comment:thread-1",
      module: "comment",
      preview: "Looks good",
      text: "Looks good to me.",
    },
  },
});

export const ageDrafts = operation({
  id: "editor.age-drafts",
  feature: "editor.composer",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "清理长期未修改的草稿", en: "Clear out old drafts" },
  what: { zh: "每个使用日为已关闭的草稿计一天，并删除 90 天未修改的草稿。", en: "Count each day of use for closed drafts and delete those unchanged for 90 days." },
  input: shape({}),
  output: shape({
    removed: list(shape({
      draft: text(240, { zh: "草稿键", en: "Draft key" }),
      module: text(60, { zh: "所属模块", en: "Owning module" }),
    }), DRAFTS_KEPT),
  }),
  writes: [writes(drafts, { fields: ["idle"], delete: true })],
  example: { input: {} },
});

export const editorStatus = operation({
  id: "editor.status",
  feature: "editor.live-field-fallback",
  does: "read",
  agent: "may",
  name: { zh: "查看编辑器状态", en: "Get editor status" },
  what: { zh: "说明当前使用的是实时预览编辑框还是退回的纯文本编辑框，以及缺失的内部能力。", en: "Report whether native live-preview fields or plain fallback fields are active and what internals are missing." },
  input: shape({}),
  output: shape({
    mode: one(["native", "plain"], { zh: "当前编辑框模式", en: "Active field mode" }),
    missing: list(text(120, { zh: "缺失的内部能力名", en: "Missing host internal name" }), 40),
    openFields: whole(0, 500, { zh: "当前打开的编辑框数量", en: "Number of open fields" }),
    drafts: whole(0, 200, { zh: "这台设备的未发送草稿数", en: "Unsent drafts on this device" }),
    triggers: list(text(80, { zh: "已注册的触发器编号", en: "Registered trigger IDs" }), 100),
  }),
  example: {
    input: {},
  },
});

export const focusPanel = operation({
  id: "editor.focus-panel",
  feature: "editor.submit-keys",
  does: "reach",
  agent: "never",
  name: { zh: "聚焦笔记面板", en: "Focus note panel" },
  what: {
    zh: "将键盘焦点移到当前笔记段落下方打开的面板（如停止或撤销按钮），按 Escape 返回光标原处。",
    en: "Move keyboard focus into the open panel below the current note paragraph (such as Stop or Undo); Escape returns to the cursor.",
  },
  input: shape({}),
  output: shape({
    focused: flag({ zh: "是否已聚焦到面板", en: "Whether a note panel received focus" }),
  }),
  says: (_input, language) => (language === "zh" ? "聚焦笔记面板" : "Focus note panel"),
  example: {
    input: {},
  },
});

export const editorModule = contract({
  id: "editor",
  fixed: true,
  alarms: true,
  name: { zh: "编辑器", en: "Editor" },
  what: { zh: "为笔记、弹窗、评论、任务和对话提供统一富文本编辑框与设备本地草稿。", en: "Provides one rich text field and device-local drafts for notes, dialogs, comments, tasks, and chats." },
  collections: [drafts],
  operations: {
    ageDrafts,
    deleteDraft,
    focusPanel,
    listDrafts,
    openDrafts,
    setDraft,
    editorStatus,
  },
  signals: [draftChanged],
  points: [draftPlaces, noteMarks, notePanels, triggers],
  gives: [
    command(focusPanel, { needs: "note" }),
    command(openDrafts, { icon: "file-pen-line" }),
  ],
  labels: {
    send: { zh: "发送", en: "Send" },
    cancel: { zh: "取消", en: "Cancel" },
    sending: { zh: "正在发送…", en: "Sending…" },
    draftSaved: { zh: "草稿已保存在这台设备", en: "Draft saved on this device" },
    changedConflict: { zh: "在你编辑期间有人修改了这段文字，请核对后再保存。", en: "Someone changed this text while you edited; review before saving." },
    fallbackNotice: { zh: "当前 Obsidian 缺少实时预览编辑框所需能力，已切换为纯文本编辑框。", en: "This Obsidian lacks an internal needed for live preview fields; using plain Markdown field." },
  },
  skill: {
    zh: "用 editor.list-drafts 查看这台设备上的未发送草稿，用 editor.status 检查编辑框是否处于退回模式；删除草稿前须经用户确认。",
    en: "Use editor.list-drafts to inspect local unsent drafts and editor.status to check native vs fallback field mode; deleting a draft asks the user first.",
  },
});
