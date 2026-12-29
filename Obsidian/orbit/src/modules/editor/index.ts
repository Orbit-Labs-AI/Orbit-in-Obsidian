import {
  deleteDraft,
  drafts,
  editorHost,
  editorModule,
  setDraft,
  triggers,
  type ContributedTrigger,
  type DraftKey,
  type EditorClockPort,
  type EditorMountedHost,
  type TriggerCode,
  type TriggerData,
} from "../../contracts/editor.ts";
import { implement, leaving, Refusal, type Item } from "../../kernel/index.ts";
import { writtenAt } from "../../shared/author.ts";
import { createKernelDraftPort, oldestClosed } from "./drafts.ts";

export default implement(editorModule, context => {
  const liveTriggers = new Map<string, ContributedTrigger>();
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
  const isOpen = (key: DraftKey) => mounted?.isOpen(key) ?? false;
  const store = createKernelDraftPort(context, isOpen);
  if (context.has(editorHost)) {
    mounted = context.use(editorHost).mount({
      store,
      clock,
      triggers: () => [...liveTriggers.values()],
      language,
      actor,
    });
  }

  const syncTriggerItems = (items: readonly Item<TriggerData, TriggerCode>[]) => {
    liveTriggers.clear();
    for (const item of items) {
      if (item.code) {
        liveTriggers.set(item.id, { id: item.id, data: item.data, code: item.code });
      } else {
        void item.load().then(
          code => {
            if (context.signal.aborted || !code) return;
            liveTriggers.set(item.id, { id: item.id, data: item.data, code });
            mounted?.syncTriggers();
          },
          () => {},
        );
      }
    }
    mounted?.syncTriggers();
  };

  const stopTriggers = context.items(triggers, items => {
    syncTriggerItems(items);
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
    stopTriggers();
    liveTriggers.clear();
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
        const oldest = existing ? undefined : oldestClosed(tx.all(drafts), isOpen);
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
          at: input.at ?? new Date(context.now()).toISOString(),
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
