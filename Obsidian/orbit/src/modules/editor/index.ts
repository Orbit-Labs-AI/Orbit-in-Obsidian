import { watchPoint } from "../../shared/points.ts";
import {
  ageDrafts,
  deleteDraft,
  draftChanged,
  draftPlaces,
  drafts,
  editorHost,
  editorModule,
  noteMarks,
  notePanels,
  setDraft,
  triggers,
  type ContributedDraftPlace,
  type ContributedNoteMarks,
  type ContributedNotePanels,
  type ContributedTrigger,
  type DraftKey,
  type DraftPlaceCode,
  type DraftPlaceData,
  type EditorClockPort,
  type EditorDraftCheckpoints,
  type EditorMountedHost,
  type NoteMarksCode,
  type NoteMarksData,
  type NotePanelsCode,
  type NotePanelsData,
  type TriggerCode,
  type TriggerData,
} from "../../contracts/editor.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { implement, leaving, Refusal, type Item, type Rec } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import { screens } from "../../ui/host.ts";
import { asWritten, state, toast, type Words } from "../../ui/index.ts";
import { fallbackPlaceOf, openDraftsDialog, type DraftSnapshot } from "./drafts-dialog.ts";
import { createEditorEraseCopy } from "./erase-copy.ts";
import { createKernelDraftPort, draftAt, draftPartsOf, idleAfter, oldestClosed, sweepDrafts, uncounted } from "./drafts.ts";

const draftWords = {
  offered: ["有未发送的草稿可以查看", "Unsent drafts are ready to view"],
  open: ["打开", "Open"],
} as const satisfies Record<string, Words>;

function sortByOrder<T extends { readonly id: string; readonly data: { readonly order?: number } }>(
  entries: Iterable<T>,
): T[] {
  return [...entries].sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0) || a.id.localeCompare(b.id));
}

export default implement(editorModule, context => {
  const owners = new Map<string, string>();
  const liveDraftPlaces = new Map<string, ContributedDraftPlace>();
  const liveTriggers = new Map<string, ContributedTrigger>();
  const liveNoteMarks = new Map<string, ContributedNoteMarks>();
  const liveNotePanels = new Map<string, ContributedNotePanels>();
  const openDialogs = new Set<{ close(): void }>();
  const draftRefreshers = new Set<() => void>();
  const notifyDraftViews = () => { for (const refresh of draftRefreshers) refresh(); };
  let timerSerial = 0;

  const clock: EditorClockPort = {
    now: () => context.now(),
    after(ms, run) {
      const key = "pause:" + String(++timerSerial);
      if (!context.signal.aborted) {
        context.work.after(ms, key, () => {
          run();
        });
      }
      return () => {
        context.work.forget(key);
      };
    },
  };

  let identityNow: IdentityReads | undefined;
  watchPoint(context, identityReads, code => { identityNow = code; });
  const language = (): "zh" | "en" => (context.say({ zh: "中文", en: "English" }) === "English" ? "en" : "zh");
  const actor = () => {
    const label = authorLabel(nameAuthor({ person: context.me, device: context.device }, {
      me: context.me,
      workspace: context.workspace.kind,
      device: context.device,
      identity: identityNow,
      nameOf: id => context.nameOf(id),
    }));
    return { id: context.me, name: label[language() === "zh" ? 0 : 1] };
  };

  let mounted: EditorMountedHost | undefined;
  const isOpen = (key: DraftKey) => mounted?.isOpen(key) ?? false;
  let checkpoints: EditorDraftCheckpoints | undefined;
  const store = {
    ...createKernelDraftPort(context, isOpen),
    attachCheckpoints(source: EditorDraftCheckpoints) { checkpoints = source; },
  };
  if (context.has(editorHost)) {
    mounted = context.use(editorHost).mount({
      holdDraft: () => context.work.hold("draft"),
      store,
      clock,
      moduleOf: id => owners.get(id),
      triggers: () => sortByOrder(liveTriggers.values()),
      noteMarks: () => sortByOrder(liveNoteMarks.values()),
      notePanels: () => sortByOrder(liveNotePanels.values()),
      language,
      actor,
    });
  }

  const makePointSync = <Data, Code>(
    target: Map<string, { readonly id: string; readonly data: Data; readonly code: Code }>,
    notify: () => void,
  ) => {
    let generation = 0;
    return (items: readonly Item<Data, Code>[]) => {
      const current = ++generation;
      target.clear();
      for (const item of items) {
        owners.set(item.id, item.module);
        if (item.code) {
          target.set(item.id, { id: item.id, data: item.data, code: item.code });
        } else {
          void item.load().then(
            code => {
              if (context.signal.aborted || !code || generation !== current) return;
              target.set(item.id, { id: item.id, data: item.data, code });
              notify();
            },
            error => {
              if (error instanceof Refusal && (error.reason === "off" || error.reason === "failed")) return;
              mounted?.fault?.(item.id, "load", error);
            },
          );
        }
      }
      notify();
    };
  };

  const syncDraftPlaceItems = makePointSync<DraftPlaceData, DraftPlaceCode>(liveDraftPlaces, notifyDraftViews);
  const syncTriggerItems = makePointSync<TriggerData, TriggerCode>(liveTriggers, () => mounted?.syncTriggers());
  const syncNoteMarkItems = makePointSync<NoteMarksData, NoteMarksCode>(liveNoteMarks, () => mounted?.syncNoteMarks?.());
  const syncNotePanelItems = makePointSync<NotePanelsData, NotePanelsCode>(liveNotePanels, () => mounted?.syncNotePanels?.());

  const stopDraftPlaces = context.items(draftPlaces, syncDraftPlaceItems);
  const stopTriggers = context.items(triggers, syncTriggerItems);
  const stopNoteMarks = context.items(noteMarks, syncNoteMarkItems);
  const stopNotePanels = context.items(notePanels, syncNotePanelItems);
  const keys = new Map<string, DraftKey>();
  const update = (rows: Iterable<Rec<typeof drafts>>, removed?: readonly string[]) => {
    const gone = new Set(removed ?? keys.keys());
    for (const row of rows) {
      gone.delete(row.key);
      keys.set(row.key, draftPartsOf(row));
    }
    for (const id of gone) {
      const key = keys.get(id);
      if (key) {
        mounted?.forgetDraft?.(key);
        checkpoints?.remove(key);
      }
      keys.delete(id);
    }
  };
  context.index(drafts, () => ({ rebuild: update, apply: update }), notifyDraftViews);
  context.hear(draftChanged, ({ kind }) => {
    if (kind === "saved") void mounted?.syncDrafts?.();
  });

  context.hear(leaving, async ({ until }, from) => {
    try {
      await mounted?.flush();
    } catch (error) {
      if (from.signal.aborted || context.now() >= Date.parse(until)) throw error;
      await mounted?.flush();
    }
  });

  context.defer(() => {
    for (const dialog of [...openDialogs]) dialog.close();
    openDialogs.clear();
    draftRefreshers.clear();

    stopDraftPlaces();
    stopTriggers();
    stopNoteMarks();
    stopNotePanels();
    liveDraftPlaces.clear();
    liveTriggers.clear();
    liveNoteMarks.clear();
    liveNotePanels.clear();
    mounted?.dispose();
    mounted = undefined;
  });

  const readSnapshots = async (filterModule?: string): Promise<DraftSnapshot[]> => {
    const rows = [...context.all(drafts)]
      .filter(row => !filterModule || row.module === filterModule)
      .map(row => ({ row, updatedAt: draftAt(context, row) ?? null }))
      .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || a.row.key.localeCompare(b.row.key));
    if (!rows.length) return [];
    const texts = await context.texts(drafts, rows.map(({ row }) => row.key), "text");
    return rows.map(({ row, updatedAt }) => ({
      key: row.key,
      module: row.module,
      parts: draftPartsOf(row),
      preview: row.preview,
      text: texts.get(row.key) ?? row.preview,
      picks: row.picks,
      lapsed: row.lapsed ?? null,
      base: row.base ?? null,
      sending: row.sending ?? null,
      question: row.question ?? null,
      updatedAt,
    }));
  };

  const placesFor = (module: string) =>
    sortByOrder(liveDraftPlaces.values()).filter(entry => entry.data.module === module);

  return {
    gives: {
      "editor.erase-copies": createEditorEraseCopy(context, checkpoints),
    },
    alarms() {
      context.work.once("tidy-drafts", "idle", () => sweepDrafts(context, isOpen));
    },
    operations: {
      setDraft(tx, input) {
        const existing = tx.get(drafts, input.draft);
        if (input.onlyNew && existing) throw new Refusal("exists", { zh: "已有草稿，未覆盖。", en: "An existing draft was left unchanged." });
        const oldest = existing ? undefined : oldestClosed(tx, isOpen);
        if (oldest?.key !== input.replace) throw new Refusal("full", setDraft.refuses.full);
        const lapsed = input.lapsed ?? existing?.lapsed;
        const values = {
          module: input.module,
          parts: input.parts ?? (existing?.parts.length ? existing.parts : [input.module, input.draft]),
          preview: input.preview,
          text: input.text,
          picks: input.picks ?? existing?.picks ?? [],
          lapsed: lapsed?.length ? lapsed : null,
          base: input.base === undefined ? existing?.base ?? null : input.base,
          sending: input.sending === undefined ? existing?.sending ?? null : input.sending,
          question: input.question === undefined ? existing?.question ?? null : input.question,
          at: input.at ?? (existing && !existing.at ? null : new Date(context.now()).toISOString()),
          idle: null,
        };
        if (existing) tx.change(drafts, input.draft, values);
        else tx.create(drafts, values, { key: input.draft });
        if (oldest) tx.do(deleteDraft, { draft: oldest.key });
      },
      deleteDraft(tx, { draft }) {
        const existing = tx.get(drafts, draft);
        if (!existing) throw new Refusal("missing", deleteDraft.refuses.missing);
        tx.delete(drafts, draft);
      },
      ageDrafts(tx) {
        const now = context.now(), removed: { draft: string; module: string }[] = [];
        for (const row of uncounted(tx, isOpen, now)) {
          const idle = idleAfter(tx, row, now);
          if (idle) tx.change(drafts, row.key, { idle });
          else {
            tx.delete(drafts, row.key);
            removed.push({ draft: row.key, module: row.module });
          }
        }
        return { removed };
      },
      async openDrafts(input, { by }) {
          if (!context.has(screens)) return { shown: "headless" as const };
          const ui = context.use(screens);
          const me = ui.stay(context.signal);
          const open = () => {
            const entries = state<readonly DraftSnapshot[]>([]);
            let closed = false;
            const refresh = () => {
              if (closed || context.signal.aborted) return;
              void readSnapshots(input.module ?? undefined).then(next => {
                if (!closed && !context.signal.aborted) entries.value = next;
              }, error => {
                if (!closed && !context.signal.aborted) ui.host.report(error, ui.here);
              });
            };
            draftRefreshers.add(refresh);
            refresh();
            const layer = openDraftsDialog(ui, {
              entries,
              placeOf(entry) {
                for (const place of placesFor(entry.module)) {
                  try {
                    const named = place.code.name?.(entry.parts);
                    if (typeof named === "string" && named.trim()) return asWritten(named);
                    if (named && typeof named === "object") return [named.zh, named.en];
                  } catch {
                  }
                }
                return fallbackPlaceOf(entry.module);
              },
              async open(entry) {
                for (const place of placesFor(entry.module)) {
                  try {
                    const result = await place.code.open(entry.parts);
                    if (result !== false) return true;
                  } catch {
                  }
                }
                return false;
              },
              async remove(entry) {
                const row = context.get(drafts, entry.key);
                if (!row) { refresh(); return; }
                await me.call(deleteDraft, { draft: entry.key }, { expect: row.$.revision });
                mounted?.forgetDraft?.(entry.parts as unknown as DraftKey);
                if (!context.signal.aborted) context.emit(draftChanged, { draft: entry.key, module: entry.module, kind: "deleted" });
                refresh();
              },
              async restore(entry) {
                await me.call(setDraft, {
                  draft: entry.key,
                  module: entry.module,
                  parts: [...entry.parts],
                  preview: entry.preview,
                  text: entry.text,
                  picks: [...entry.picks],
                  ...(entry.lapsed?.length ? { lapsed: [...entry.lapsed] } : {}),
                  base: entry.base,
                  sending: entry.sending,
                  question: entry.question,
                  ...(entry.updatedAt ? { at: entry.updatedAt } : {}),
                });
                if (!context.signal.aborted) context.emit(draftChanged, { draft: entry.key, module: entry.module, kind: "saved" });
                refresh();
              },
            }, () => {
              closed = true;
              draftRefreshers.delete(refresh);
              if (layer) openDialogs.delete(layer);
            });
            if (layer) openDialogs.add(layer);
            else { closed = true; draftRefreshers.delete(refresh); }
          };
          if (by.agent) {
            toast(ui.here, { key: "editor.open-drafts", text: draftWords.offered, action: { label: draftWords.open, onPress: open }, lasting: true });
            return { shown: "offered" as const };
          }
          open();
          return { shown: "here" as const };
      },
      listDrafts(input, eye) {
        const limit = input.limit ?? 200;
        const rows = [...eye.all(drafts)]
          .filter(row => !input.module || row.module === input.module)
          .map(row => ({ row, updatedAt: draftAt(eye, row) }))
          .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || a.row.key.localeCompare(b.row.key))
          .slice(0, limit);
        return {
          drafts: rows.map(({ row, updatedAt }) => ({
            key: row.key,
            module: row.module,
            preview: row.preview,
            length: row.text.length,
            ...(updatedAt ? { updatedAt } : {}),
            sending: row.sending ?? null,
          })),
        };
      },
      editorStatus(_input, eye) {
        const status = mounted?.status() ?? { mode: "plain" as const, missing: [] as readonly string[], openFields: 0 };
        const draftCount = [...eye.all(drafts)].length;
        return {
          mode: status.mode,
          missing: [...status.missing],
          openFields: status.openFields,
          drafts: draftCount,
          triggers: [...liveTriggers.keys()].sort(),
        };
      },
      focusPanel: {
        async run() {
          return { focused: mounted?.focusPanel?.() ?? false };
        },
      },
    },
  };
});
