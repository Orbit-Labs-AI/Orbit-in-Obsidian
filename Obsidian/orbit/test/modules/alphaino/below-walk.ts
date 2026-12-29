import { createElement } from "preact";
import { belowAnswer } from "../../../src/contracts/agent.ts";
import { keepReading } from "../../../src/contracts/alphaino.ts";
import { fields, type FieldsService } from "../../../src/contracts/editor.ts";
import { contract, implement, json, key, operation, shape, text, view, type Module, type Of, type Screen } from "../../../src/kernel/index.ts";
import { keepSources } from "../../../src/modules/alphaino/chats.ts";
import { usesOf } from "../../../src/modules/alphaino/page/use.ts";
import { h, mount, screens, state, Thread } from "../../../src/ui/index.ts";

const walkInput = shape({
  request: key("request"),
  words: text(10_000),
  cited: text(10_000),
});

export const walkView = view({
  id: "belowwalk.view",
  feature: "alphaino.answer-sources",
  name: { zh: "AlphainO", en: "AlphainO" },
  icon: "orbit",
  place: "side",
  input: walkInput,
});

export const openWalk = operation({
  id: "belowwalk.open",
  feature: "alphaino.answer-sources",
  does: "read",
  agent: "may",
  name: { zh: "打开回答依据演练", en: "Open answer sources walk" },
  what: { zh: "测试用侧栏视图", en: "Sidebar view for the chat-below walk" },
  input: walkInput,
});

export const recordReading = operation({
  id: "belowwalk.record",
  feature: "alphaino.answer-sources",
  does: "read",
  agent: "may",
  name: { zh: "写入测试依据", en: "Record reading for walk" },
  what: { zh: "调用 keepSources", en: "Calls keepSources for the walk" },
  input: keepReading.input,
});

export const inspectCursor = operation({
  id: "belowwalk.cursor",
  feature: "alphaino.use-answer",
  does: "read",
  agent: "may",
  name: { zh: "读取光标位置", en: "Inspect cursor" },
  what: { zh: "返回 Notes.cursor()", en: "Returns Notes.cursor()" },
  input: shape({}),
  output: json(),
});

const walkContract = contract({
  id: "belowwalk",
  name: { zh: "回答演练", en: "Below walk" },
  operations: { inspectCursor, openWalk, recordReading },
  gives: [walkView],
});

export const modules: readonly Module[] = [{
  of: walkContract,
  load: async () => ({
    default: implement(walkContract, context => {
      const ui = () => context.use(screens);
      const getFields = (): FieldsService => context.use(fields);
      let belowItems: readonly { readonly id: string; readonly code?: { readonly draw: (screen: Screen, stay: any) => void }; load(): Promise<{ readonly draw: (screen: Screen, stay: any) => void }> }[] = [];
      const belowReady = new Promise<void>(resolve => {
        context.defer(context.items(belowAnswer, now => {
          belowItems = now as typeof belowItems;
          resolve();
        }));
      });
      return {
        operations: {
          openWalk: input => ui().open(walkView, input),
          recordReading: input => {
            const ac = new AbortController();
            return keepSources(ui().stay(AbortSignal.any([context.signal, ac.signal])), input as Of<typeof keepReading.input>).finally(() => ac.abort());
          },
          inspectCursor: () => ui().notes.cursor(),
        },
        gives: {
          "belowwalk.view": (screen, stay) => {
            const { request, words, cited } = screen.input as Of<typeof walkInput>;
            const screensNow = ui();
            const fieldsNow = getFields();
            mount(screensNow.host, screen, stay, surface => {
              const around = {
                surface,
                screens: screensNow,
                fields: fieldsNow,
                box: state(null),
                passages: { mark: () => () => {} },
              };
              let slotEl: HTMLDivElement | null = null;
              let slotAc: AbortController | null = null;
              const mountBelow = (el: HTMLDivElement | null) => {
                if (el === slotEl) return;
                slotAc?.abort();
                slotAc = null;
                slotEl = el;
                if (!el) return;
                const ac = new AbortController();
                slotAc = ac;
                stay.leaving(() => ac.abort());
                void belowReady.then(async () => {
                  if (ac.signal.aborted) return;
                  const item = belowItems.find(one => one.id === "alphaino.sources");
                  if (!item) return;
                  const drawn = item.code ?? await item.load();
                  if (ac.signal.aborted) return;
                  const childScreen: Screen = {
                    el,
                    signal: ac.signal,
                    input: { request },
                    title() {},
                    close() { ac.abort(); },
                    pressed: event => screen.pressed(event),
                    host: screen.host ?? screensNow.host,
                  };
                  drawn.draw(childScreen, screensNow.stay(ac.signal));
                });
              };
              return () => h(Thread, {
                label: ["AlphainO", "AlphainO"],
                entries: [
                  {
                    id: "q1",
                    author: { kind: "person", name: "You" },
                    body: {
                      key: "q1-body",
                      draw: (el, life) => {
                        const shown = fieldsNow(life);
                        shown.show(el, { text: "秋季有多少艘渔船需要缴纳停泊费？", shape: "long" });
                      },
                    },
                  },
                  {
                    id: "a1",
                    author: { kind: "agent", name: "AlphainO", model: "gemini" },
                    body: {
                      key: "a1-body",
                      draw: (el, life) => {
                        const shown = fieldsNow(life);
                        shown.show(el, { text: cited, shape: "long" });
                      },
                    },
                    actions: usesOf(around, { turn: "turn:walk1", request, words }),
                    block: createElement("div", { ref: mountBelow, class: "orbit-walk-below" }),
                  },
                ],
              });
            });
          },
        },
      };
    }),
  }),
}];
