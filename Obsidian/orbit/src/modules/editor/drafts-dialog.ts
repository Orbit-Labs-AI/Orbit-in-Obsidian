import type { DraftBase, DraftKey, PickedItem, SendingQuestion } from "../../contracts/editor.ts";
import { ActionRow, asWritten, Button, counted, EmptyState, h, list, openDialog, sentence, Time, toast, type Child, type Fact, type Form, type Live, type Screens, type Words } from "../../ui/index.ts";

export interface DraftSnapshot {
  readonly key: string;
  readonly module: string;
  readonly parts: DraftKey;
  readonly preview: string;
  readonly text: string;
  readonly picks: readonly PickedItem[];
  readonly lapsed: readonly PickedItem[] | null;
  readonly base: DraftBase | null;
  readonly sending: string | null;
  readonly question: SendingQuestion | null;
  readonly updatedAt: string | null;
}

export interface DraftsSource {
  readonly entries: Live<readonly DraftSnapshot[]>;
  placeOf(entry: DraftSnapshot): Words | null;
  open(entry: DraftSnapshot): Promise<boolean>;
  remove(entry: DraftSnapshot): Promise<void>;
  restore(entry: DraftSnapshot): Promise<void>;
}

const MODULE_PLACES: Readonly<Record<string, Words>> = {
  comment: ["评论", "Comment"],
  chat: ["对话", "Chat"],
  alphaino: ["对话", "Chat"],
  task: ["任务", "Task"],
  decision: ["决策", "Decision"],
  message: ["消息", "Message"],
  detail: ["详情", "Detail"],
  note: ["笔记", "Note"],
  editor: ["编辑框", "Text field"],
};

const words = {
  title: ["未发送草稿", "Unsent drafts"],
  listLabel: ["未发送草稿列表", "Unsent drafts"],
  placeCol: ["位置", "Place"],
  ageCol: ["时间", "Edited"],
  summary: ["这台设备上有 {count}。点开即可回到原处继续写。", "{count} on this device. Open one to keep writing where it belongs."],
  emptyReason: ["没有未发送草稿", "No unsent drafts"],
  emptyDetail: ["未发送的文字会自动留在这台设备上，方便之后回来接着写。", "Words you type and do not send stay on this device until you send or delete them."],
  remove: ["删除", "Delete"],
  deleted: ["已删除草稿。", "Draft deleted."],
  undo: ["撤销", "Undo"],
  copy: ["复制文字", "Copy text"],
  copied: ["已复制草稿文字。", "Draft text copied."],
  blank: ["（空白草稿）", "(Empty draft)"],
  missingPlace: ["这条草稿原来的位置暂时打不开，你可以直接复制文字或删除它。", "The place where this draft belongs could not be opened. You can copy its words or delete it."],
  actions: ["草稿操作", "Draft actions"],
  detailMeta: ["{place} · {age}", "{place} · {age}"],
  detailPlaceOnly: ["{place}", "{place}"],
} satisfies Record<string, Words>;

export function fallbackPlaceOf(module: string): Words {
  return MODULE_PLACES[module] ?? asWritten(module);
}

function wordsOf(entry: DraftSnapshot): string {
  return entry.preview || entry.text.replace(/\s+/g, " ").trim();
}

function openDetailPage(
  form: Pick<Form<Record<string, never>>, "go">,
  entry: DraftSnapshot,
  source: DraftsSource,
  ui: Pick<Screens, "host" | "here">,
  onRemove: (item: DraftSnapshot) => void,
): void {
  const place = source.placeOf(entry) ?? fallbackPlaceOf(entry.module);
  const clip = async () => {
    const win = ui.here.win.peek();
    try {
      await win.navigator?.clipboard?.writeText(entry.text);
      toast(ui.here, { key: `editor:draft-copied:${entry.key}`, text: words.copied });
    } catch (error) {
      ui.host.report(error, ui.here);
    }
  };
  form.go({
    key: `editor:draft:${entry.key}`,
    title: place,
    width: "medium",
    start: {},
    draw: inner => [
      entry.updatedAt
        ? sentence(words.detailMeta, { place, age: h(Time, { at: entry.updatedAt, as: "ago" }) }, "side")
        : sentence(words.detailPlaceOnly, { place }, "side"),
      sentence(words.missingPlace, {}, "side"),
      sentence(asWritten("{body}"), { body: asWritten(entry.text) }),
      h(ActionRow, { key: "actions", label: words.actions },
        h(Button, { key: "copy", icon: "copy", label: words.copy, tone: "main", onPress: clip }),
        h(Button, { key: "delete", icon: "trash-2", label: words.remove, onPress: () => { onRemove(entry); inner.back(); } }),
      ),
    ],
  });
}

export function openDraftsDialog(
  ui: Pick<Screens, "host" | "here">,
  source: DraftsSource,
  onClose?: () => void,
): { close(): void } | null {
  const removeWithUndo = (entry: DraftSnapshot) => {
    void source.remove(entry).then(() => {
      toast(ui.here, {
        key: `editor:draft-deleted:${entry.key}`,
        text: words.deleted,
        action: {
          label: words.undo,
          onPress: () => {
            void source.restore(entry).catch(error => { ui.host.report(error, ui.here); });
          },
        },
      });
    }, error => {
      ui.host.report(error, ui.here);
    });
  };

  const facts: readonly Fact<DraftSnapshot>[] = [
    { id: "place", name: words.placeCol, width: 140, draw: row => source.placeOf(row) ?? fallbackPlaceOf(row.module) },
    { id: "age", name: words.ageCol, width: 96, end: true, draw: row => row.updatedAt ? h(Time, { at: row.updatedAt, as: "ago" }) : null },
  ];
  const id = (row: DraftSnapshot) => row.key;
  const name = (row: DraftSnapshot) => wordsOf(row) || (ui.host.language.peek() === "zh" ? words.blank[0] : words.blank[1]);
  const actions = (row: DraftSnapshot) => [{ id: "delete", icon: "trash-2", label: words.remove, onPress: () => removeWithUndo(row) }];

  const layer = openDialog(ui.here, ui.host.life, {
    key: "editor:drafts",
    title: words.title,
    width: "medium",
    start: {},
    draw: (form): Child => {
      const rows = source.entries.value;
      if (!rows.length) {
        return h(EmptyState, { reason: words.emptyReason, detail: words.emptyDetail });
      }
      return [
        sentence(words.summary, { count: counted(rows.length, "条未发送草稿", "unsent draft", "unsent drafts") }, "side"),
        list<DraftSnapshot>({
          label: words.listLabel,
          place: "editor.drafts",
          rows,
          id,
          name,
          facts,
          actions,
          onOpen: entry => {
            void source.open(entry).then(opened => {
              if (opened) form.layer.close("done");
              else openDetailPage(form, entry, source, ui, removeWithUndo);
            }, error => {
              ui.host.report(error, ui.here);
              openDetailPage(form, entry, source, ui, removeWithUndo);
            });
          },
          empty: words.emptyReason,
        }),
      ];
    },
    onClose: () => {
      onClose?.();
    },
  });
  return layer;
}
