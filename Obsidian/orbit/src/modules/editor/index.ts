import {
  DRAFTS_KEPT,
  deleteDraft,
  drafts,
  editorHost,
  editorModule,
  noteMarks,
  notePanels,
  setDraft,
  triggers,
  type ContributedNoteMarks,
  type ContributedNotePanels,
  type ContributedTrigger,
  type EditorClockPort,
  type EditorMountedHost,
  type NoteMarksCode,
  type NoteMarksData,
  type NotePanelsCode,
  type NotePanelsData,
  type TriggerCode,
  type TriggerData,
} from "../../contracts/editor.ts";
import { implement, leaving, Refusal, type Item } from "../../kernel/index.ts";
import { writtenAt } from "../../shared/author.ts";
import { createKernelDraftPort, draftPartsOf } from "./drafts.ts";

function sortByOrder<T extends { readonly id: string; readonly data: { readonly order?: number } }>(
  entries: Iterable<T>,
): T[] {
  return [...entries].sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0) || a.id.localeCompare(b.id));
}

export default implement(editorModule, context => {
  const owners = new Map<string, string>();
  const liveTriggers = new Map<string, ContributedTrigger>();
  const liveNoteMarks = new Map<string, ContributedNoteMarks>();
  const liveNotePanels = new Map<string, ContributedNotePanels>();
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

  const language = (): "zh" | "en" => (context.say({ zh: "zh", en: "en" }) === "en" ? "en" : "zh");
  const actor = () => ({ id: context.me, name: context.nameOf(context.me) });

  let mounted: EditorMountedHost | undefined;
  const store = createKernelDraftPort(context, key => mounted?.isOpen(key) ?? false);
  if (context.has(editorHost)) {
    mounted = context.use(editorHost).mount({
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

  const syncTriggerItems = makePointSync<TriggerData, TriggerCode>(liveTriggers, () => mounted?.syncTriggers());
  const syncNoteMarkItems = makePointSync<NoteMarksData, NoteMarksCode>(liveNoteMarks, () => mounted?.syncNoteMarks?.());
  const syncNotePanelItems = makePointSync<NotePanelsData, NotePanelsCode>(liveNotePanels, () => mounted?.syncNotePanels?.());

  const stopTriggers = context.items(triggers, syncTriggerItems);
  const stopNoteMarks = context.items(noteMarks, syncNoteMarkItems);
  const stopNotePanels = context.items(notePanels, syncNotePanelItems);

  context.hear(leaving, async () => {
    await mounted?.flush();
  });

  context.defer(() => {
    stopTriggers();
    stopNoteMarks();
    stopNotePanels();
    liveTriggers.clear();
    liveNoteMarks.clear();
    liveNotePanels.clear();
    mounted?.dispose();
    mounted = undefined;
  });

  return {
    alarms() {
      context.work.once("tidy-drafts", "idle", async () => {
        await mounted?.tidy(context.now());
      });
    },
    operations: {
      setDraft(tx, input) {
        const existing = tx.get(drafts, input.draft);
        const parts = input.parts ? [...input.parts] : existing?.parts.length ? [...existing.parts] : [input.module, input.draft];
        const at = input.at ?? new Date(context.now()).toISOString();
        const picks = input.picks ? [...input.picks] : existing?.picks ? [...existing.picks] : [];
        const lapsed = input.lapsed ? [...input.lapsed] : existing?.lapsed ? [...existing.lapsed] : undefined;
        const base = input.base === undefined ? existing?.base ?? null : input.base;
        const sending = input.sending === undefined ? existing?.sending ?? null : input.sending;
        const question = input.question === undefined ? existing?.question ?? null : input.question;
        if (existing) {
          tx.change(drafts, input.draft, {
            module: input.module,
            parts,
            preview: input.preview,
            text: input.text,
            picks,
            lapsed: lapsed?.length ? lapsed : null,
            base,
            sending,
            question,
            at,
          });
        } else {
          if ([...tx.all(drafts)].length >= DRAFTS_KEPT) throw new Refusal("full", setDraft.refuses.full);
          tx.create(
            drafts,
            {
              module: input.module,
              parts,
              preview: input.preview,
              text: input.text,
              picks,
              ...(lapsed?.length ? { lapsed } : {}),
              base,
              sending,
              question,
              at,
            },
            { key: input.draft },
          );
        }
      },
      deleteDraft(tx, { draft }) {
        const existing = tx.get(drafts, draft);
        if (!existing) throw new Refusal("missing", deleteDraft.refuses.missing);
        tx.delete(drafts, draft);
      },
      listDrafts(input, eye) {
        const limit = input.limit ?? 200;
        const rows = [...eye.all(drafts)]
          .filter(row => !input.module || row.module === input.module)
          .sort((a, b) => {
            const atA = a.at ?? writtenAt(a.$.last) ?? "";
            const atB = b.at ?? writtenAt(b.$.last) ?? "";
            return atB.localeCompare(atA) || a.key.localeCompare(b.key);
          })
          .slice(0, limit);
        return {
          drafts: rows.map(row => ({
            key: row.key,
            module: row.module,
            preview: row.preview,
            length: row.text.length,
            updatedAt: row.at ?? writtenAt(row.$.last) ?? "",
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
    },
  };
});
