import type { PartCode, Place } from "../../contracts/detail.ts";
import { fileRegister, noteScope, type FileRegister, type NoteScope } from "../../contracts/document.ts";
import { listPlaces } from "../../contracts/embed.ts";
import { files, type Context, type Eye, type Key, type Look, type Of } from "../../kernel/index.ts";
import type { KnownItems } from "./known.ts";
import { findItemLinks } from "../../shared/item-link.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { noteTitle } from "../../shared/path.ts";
import { asWritten, Button, FailedState, h, list, LoadingState, mount, screens, sentence, state, type AnswerState } from "../../ui/index.ts";

const MAX_PLACES = 500;

export function createPlaces(context: Context, known: KnownItems) {
  let register: FileRegister | undefined;
  let scope: NoteScope | undefined;
  context.defer(context.items(fileRegister, items => {
    register = items[0]?.code;
    if (!register && items[0]) void items[0].load().then(code => { register = code; });
  }));
  context.defer(context.items(noteScope, items => {
    scope = items[0]?.code;
    if (!scope && items[0]) void items[0].load().then(code => { scope = code; });
  }));

  const mayRead = (path: string, eye: Look): boolean => {
    const priv = register?.privacy(path, eye) ?? "unknown";
    return priv === "shared" || eye.readPrivate();
  };

  const findPlaces = async (item: Key, eye: Eye): Promise<Of<typeof listPlaces["output"]>> => {
    const store = context.has(files) ? context.use(files) : undefined;
    if (!store) return { places: [], left: 0 };
    const candidates = [...store.all()]
      .filter(info => !info.folder && /\.md$/i.test(info.path) && (!scope || scope.why(info.path) === null) && mayRead(info.path, eye))
      .map(info => info.path)
      .sort();

    const places: { file: string; path: string; at: string; line: string }[] = [];
    let total = 0;

    for (const path of candidates) {
      if (eye.signal.aborted) break;
      let text: string;
      try { text = await store.read(path); } catch { continue; }
      if (!text.includes("obsidian://") && !text.includes(item)) continue;
      const hits = findItemLinks(parse(text), known.blocks).filter(one => one.item === item);
      for (const hit of hits) {
        total++;
        if (places.length < MAX_PLACES) {
          const key = register?.keyOf(path, eye) ?? path;
          places.push({ file: key, path, at: hit.at, line: hit.lineText.slice(0, 2_000) });
        }
      }
    }

    return { places, left: Math.max(0, total - places.length) };
  };

  const detailPart: PartCode = {
    draw(screen, stay) {
      const { item } = screen.input as Place;
      mount(screen, stay, surface => {
        const search = state<AnswerState<Of<typeof listPlaces.output>> | null>(null);
        return () => {
          const found = search.value;
          if (!found) return h(Button, {
            icon: "search", label: ["查找提到它的笔记", "Find notes that name it"],
            onPress: () => { search.value ??= surface.answer<Of<typeof listPlaces.output>>(listPlaces, { item }); },
          });
          if (!found.ready.value) return h(LoadingState, { kind: "inline" });
          const result = found.value.value;
          if (found.error.value || !result) {
            return h(FailedState, { density: "inline", cause: ["未能查找提到它的笔记。", "Could not find notes that name this item."] });
          }
          const { places, left } = result;
          const count = new Set(places.map(one => one.path)).size;
          return [
            left ? sentence(["还有 {n} 处未列出。", left === 1 ? "{n} more mention not shown." : "{n} more mentions not shown."], { n: asWritten(String(left)) }, "side")
              : count ? sentence(["{n} 篇笔记提到它", count === 1 ? "{n} note names it" : "{n} notes name it"], { n: asWritten(String(count)) }, "side") : null,
            list({
              label: ["提到它的笔记", "Notes that name it"], place: "embed.where",
              rows: places.map((place, index) => ({ ...place, index })),
              id: row => `${row.path}#${row.at}#${row.index}`, name: row => noteTitle(row.path),
              more: row => asWritten(row.line), facts: [],
              empty: ["没有笔记提到它。", "No notes name this item."],
              onOpen: row => context.use(screens).notes.show(row.path),
            }),
          ];
        };
      });
    },
  };
  return { findPlaces, detailPart };
}
