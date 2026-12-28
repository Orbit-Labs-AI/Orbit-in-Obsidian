import {
  deleteDraft,
  draftChanged,
  draftPlaces,
  drafts,
  editorHost,
  editorModule,
  triggers,
  type ContributedTrigger,
  type DraftPlaceCode,
  type DraftPlaceData,
  type EditorClockPort,
  type EditorMountedHost,
  type TriggerCode,
  type TriggerData,
} from "../../contracts/editor.ts";
import { implement, leaving, Refusal, type Item } from "../../kernel/index.ts";
import { createKernelDraftPort, draftPartsOf } from "./drafts.ts";



export default implement(editorModule, context => {
  const liveTriggers = new Map<string, ContributedTrigger>();
  const livePlaces = new Map<string, Item<DraftPlaceData, DraftPlaceCode>>();
  let timerSerial = 0;

  const clock: EditorClockPort = {
    now: () => context.now(),
    setTimeout(fn, ms) {
      const key = "pause:" + String(++timerSerial);
      if (!context.signal.aborted) {
        context.work.after(ms, key, () => {
          fn();
        });
      }
      return key;
    },
    clearTimeout(handle) {
      if (typeof handle === "string") context.work.forget(handle);
    },
  };

  const store = createKernelDraftPort(context);
  const language = (): "zh" | "en" => (context.say({ zh: "zh", en: "en" }) === "en" ? "en" : "zh");
  const actor = () => ({ id: context.me, name: context.nameOf(context.me) });

  let mounted: EditorMountedHost | undefined;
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

  const stopPlaces = context.items(draftPlaces, items => {
    livePlaces.clear();
    for (const item of items) livePlaces.set(item.data.module, item);
  });

  context.hear(leaving, async () => {
    await mounted?.flush();
  });

  context.defer(() => {
    stopTriggers();
    stopPlaces();
    liveTriggers.clear();
    livePlaces.clear();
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
            base,
            sending,
            question,
            at,
          });
        } else {
          tx.create(
            drafts,
            {
              module: input.module,
              parts,
              preview: input.preview,
              text: input.text,
              picks,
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
            const atA = a.at ?? a.$.last.at;
            const atB = b.at ?? b.$.last.at;
            return atB.localeCompare(atA) || a.key.localeCompare(b.key);
          })
          .slice(0, limit);
        return {
          drafts: rows.map(row => ({
            key: row.key,
            module: row.module,
            preview: row.preview,
            length: row.text.length,
            updatedAt: row.at ?? row.$.last.at,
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
    gives: {
      "editor.drafts": (screen, stay) => {
        const doc = screen.el.ownerDocument;
        screen.title(stay.say(editorModule.name));
        stay.live(
          drafts,
          {
            order: (a, b) => {
              const atA = a.at ?? a.$.last.at;
              const atB = b.at ?? b.$.last.at;
              return atB < atA ? -1 : atB > atA ? 1 : 0;
            },
          },
          (rows, _diff, caller) => {
            if (!rows.length) {
              const empty = doc.createElement("div");
              empty.textContent = stay.say(editorModule.labels.noDrafts);
              screen.el.replaceChildren(empty);
              return;
            }
            const nodes = rows.map(row => {
              const item = doc.createElement("div");
              const label = doc.createElement("span");
              const place = livePlaces.get(row.module);
              const key = draftPartsOf(row);
              const title = place?.code ? place.code.name(key) : row.preview || row.key;
              label.textContent = title;
              item.appendChild(label);
              if (place) {
                const openBtn = doc.createElement("button");
                openBtn.textContent = stay.say(editorModule.labels.openDraft);
                openBtn.onclick = () => {
                  void place.load().then(code => code?.open(key));
                  screen.close();
                };
                item.appendChild(openBtn);
              }
              const dropBtn = doc.createElement("button");
              dropBtn.textContent = stay.say(editorModule.labels.discard);
              dropBtn.onclick = () => {
                void caller.call(deleteDraft, { draft: row.key }, { expect: row.$.revision }).then(() => {
                  if (!context.signal.aborted) {
                    context.emit(draftChanged, { draft: row.key, module: row.module, kind: "deleted" });
                  }
                });
              };
              item.appendChild(dropBtn);
              return item;
            });
            screen.el.replaceChildren(...nodes);
          },
        );
      },
    },
  };
});
