import { getSources, openChat, turns, type TurnKey } from "../../../contracts/alphaino.ts";
import { anchors } from "../../../contracts/anchor.ts";
import { comments, openThread, type CommentKey } from "../../../contracts/comment.ts";
import { openItem } from "../../../contracts/detail.ts";
import { ensureFile, getFile } from "../../../contracts/document.ts";
import {
  createEntry, entries, memoryLimits, memoryPage, memoryRefusals, rememberThis, type MemoryKey, type memoryModule, type Source,
} from "../../../contracts/memory.ts";
import { digest, Refusal, type Context, type Implementation, type Key, type Of, type Stay } from "../../../kernel/index.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { find, spanOf, type Place } from "../../../shared/markdown/place.ts";
import { FileText } from "../../../shared/markdown/text.ts";
import { fileOfPlace, sliceSafe } from "../../../shared/passage/rules.ts";
import { noteTitle } from "../../../shared/path.ts";
import { watchPoint } from "../../../shared/points.ts";
import { asWritten, h, openDialog, pair, screens, sentence, toast, WritingField, type Screens, type Words } from "../../../ui/index.ts";
import type { Actions } from "../page/actions.ts";
import { fromSelection } from "../page/presentation.ts";
import type { createPlaces } from "../places.ts";

const nothing = (): never => { throw new Refusal("nothing", rememberThis.refuses.nothing); };
type Input = Of<typeof rememberThis.input>;
type PlaceNow = ReturnType<typeof createPlaces>["placeNow"];
type Operations = Pick<Implementation<typeof memoryModule>["operations"], "openMemory" | "rememberThis">;

export async function visit(at: string, stay: Stay, ui: Screens) {
  if (at.startsWith("file:")) {
    const { out } = await stay.call(getFile, { file: fileOfPlace(at) });
    if (out.is !== "here") return nothing();
    const raw = at.includes("/") ? await ui.notes.text(out.path) : null;
    if (raw === null) return ui.notes.show(out.path);
    const text = new FileText(raw).text, tree = parse(text), found = find(tree, at as Place);
    const span = found.state === "same" || found.state === "changed" ? spanOf(tree, found.at) : undefined;
    return ui.notes.show(out.path, span, now => new FileText(now).text === text);
  }
  if (at.startsWith("comment:")) {
    const comment = at as CommentKey, thread = stay.get(comments, comment)?.thread;
    return thread ? stay.call(openThread, { thread, comment }) : nothing();
  }
  if (at.startsWith("turn:")) {
    const turn = at as TurnKey, chat = stay.get(turns, turn)?.chat;
    return chat ? stay.call(openChat, { chat, turn }) : nothing();
  }
  return stay.call(openItem, { item: at as Key });
}

async function basis(item: Key, stay: Stay): Promise<Source[]> {
  if (!item.startsWith("turn:") || !stay.may(getSources).yes) return [];
  const request = stay.get(turns, item as TurnKey)?.request;
  if (!request) return [];
  const { out } = await stay.call(getSources, { request });
  return out.sources.flatMap(({ address, state }) => {
    if (!address?.startsWith("memory:") || state === "not-allowed") return [];
    const row = stay.get(entries, address as MemoryKey);
    return row ? [{ at: address, title: sliceSafe(row.text, 0, memoryLimits.title) }] : [];
  });
}

export function memoryWays(context: Context, placeNow: PlaceNow, actions: (stay: Stay) => Actions): Operations {
  const engine = watchPoint(context, anchors);
  async function selection({ item, path }: Input, ui: Screens, stay: Stay) {
    if (item) {
      const found = await placeNow(stay, item);
      if (typeof found === "string") return nothing();
      const input = fromSelection(item, found.title, found.words);
      const sources = [...input.sources ?? [], ...await basis(item, stay)];
      return { ...input, sources };
    }
    const picked = ui.notes.picked();
    if (!picked || path && path !== picked.path || !picked.spans.length) return nothing();
    await engine.ready;
    if (!engine.now) return nothing();
    const { out: { file } } = await stay.call(ensureFile, { path: picked.path });
    const { version } = engine.now.see(file, picked.text);
    const selected = await Promise.all(picked.spans.map(async span => {
      const { read } = await engine.now!.read(file, version, span);
      const words = picked.text.slice(span.from, span.to);
      return { at: read.place, words, title: noteTitle(picked.path) };
    }));
    const [first] = selected;
    if (!first) return nothing();
    const input = fromSelection(first.at, first.title, selected.map(one => one.words).join("\n"));
    return { ...input, sources: selected.map(({ at, title, words }) => ({ at, title, words: sliceSafe(words, 0, memoryLimits.quote) })) };
  }
  const offer = (key: string, text: Words, onPress: () => Promise<void>) => {
    toast(context.use(screens).here, { key, text, lasting: true, arrives: true, action: { label: ["打开", "Open"], onPress } });
    return { shown: "offered" } as const;
  };
  return {
    async openMemory(input, { by }) {
      const open = () => context.use(screens).open(memoryPage, input);
      if (by.agent) return offer("memory.open", ["Agent 想打开记忆", "Your agent wants to open Memory"], open);
      await open();
      return { shown: "here" };
    },
    async rememberThis(input, { by }) {
      const show = async () => {
        const ui = context.use(screens), stay = ui.stay(context.signal), value = await selection(input, ui, stay);
        if (!value.text.trim()) return nothing();
        if ((value.details?.length ?? 0) > memoryLimits.details || value.sources.length > memoryLimits.sources) {
          throw new Refusal("too-much", memoryRefusals["too-much"]);
        }
        openDialog(ui.here, ui.host.life, {
          key: `memory.keep:${digest(JSON.stringify([stay.me, value.sources, input.about]))}`,
          title: ["记住这个", "Remember this"], start: { text: value.text },
          draw: ({ fields }) => [
            h(WritingField, { label: ["记住什么", "What to remember"], value: fields.text, first: true }),
            !!value.details && sentence(["说明：{text}", "Details: {text}"], { text: asWritten(value.details) }),
            ...value.sources.map(one => sentence(["来源：{title} {quote}", "Source: {title} {quote}"], { title: asWritten(one.title), quote: asWritten(one.words ?? "") }, "side")),
            !!input.about?.length && sentence(["归类：{names}", "About: {names}"], { names: asWritten(input.about.join(", ")) }),
          ],
          save: {
            label: ["记住", "Remember"], refuse: ({ text }) => text.trim() ? null : pair(memoryRefusals.empty),
            run: async ({ text }) => {
              const { act, out } = await stay.call(createEntry, { ...value, text, ...input.about && { about: input.about } });
              actions(stay).done(out.already ? ["已经记过了", "Already remembered"] : ["已记住", "Remembered"], act);
            },
          },
        });
      };
      if (by.agent) return offer("memory.remember", ["Agent 建议记住这段内容", "Your agent suggests remembering this"], show);
      await show();
      return { shown: "here" };
    },
  };
}
