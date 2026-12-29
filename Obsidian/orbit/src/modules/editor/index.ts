import {
  ageDrafts,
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
  type DraftKey,
  type EditorClockPort,
  type EditorMountedHost,
  type NoteMarksCode,
  type NoteMarksData,
  type NotePanelsCode,
  type NotePanelsData,
  type TriggerCode,
  type TriggerData,
} from "../../contracts/editor.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { implement, leaving, Refusal, type Item } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import { createKernelDraftPort, draftAt, idleAfter, oldestClosed, sweepDrafts, uncounted } from "./drafts.ts";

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

  let identityNow: IdentityReads | undefined;
  const stopIdentity = context.items(identityReads, items => {
    const item = items[0];
    if (!item) { identityNow = undefined; return; }
    if (item.code) { identityNow = item.code; return; }
    void item.load().then(code => { if (!context.signal.aborted) identityNow = code; }, () => {});
  });
  context.defer(stopIdentity);
  const language = (): "zh" | "en" => (context.say({ zh: "zh", en: "en" }) === "en" ? "en" : "zh");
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
  const store = createKernelDraftPort(context, isOpen);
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

  const syncTriggerItems = makePointSync<TriggerData, TriggerCode>(liveTriggers, () => mounted?.syncTriggers());
  const syncNoteMarkItems = makePointSync<NoteMarksData, NoteMarksCode>(liveNoteMarks, () => mounted?.syncNoteMarks?.());
  const syncNotePanelItems = makePointSync<NotePanelsData, NotePanelsCode>(liveNotePanels, () => mounted?.syncNotePanels?.());

  const stopTriggers = context.items(triggers, syncTriggerItems);
  const stopNoteMarks = context.items(noteMarks, syncNoteMarkItems);
  const stopNotePanels = context.items(notePanels, syncNotePanelItems);

  context.hear(leaving, async ({ until }, from) => {
    try {
      await mounted?.flush();
    } catch (error) {
      if (from.signal.aborted || context.now() >= Date.parse(until)) throw error;
      await mounted?.flush();
    }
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
      context.work.once("tidy-drafts", "idle", () => sweepDrafts(context, isOpen));
    },
    operations: {
      setDraft(tx, input) {
        const existing = tx.get(drafts, input.draft);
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
