import type { PartCode, Row } from "../../contracts/detail.ts";
import { fileRegister, noteScope, type FileRegister, type NoteScope } from "../../contracts/document.ts";
import type { listPlaces } from "../../contracts/embed.ts";
import { files, type Context, type Eye, type Key, type Look, type Of } from "../../kernel/index.ts";
import { findItemLinks } from "../../shared/item-link.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { noteTitle } from "../../shared/path.ts";

const MAX_PLACES = 500;

export function createPlaces(context: Context) {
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
      const hits = findItemLinks(parse(text)).filter(one => one.item === item);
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
    rows(item, stay, show) {
      let stopped = false;
      const eye: Eye = Object.create(stay, { signal: { value: stay.signal } });
      void findPlaces(item, eye).then(({ places }) => {
        if (stopped) return;
        const rows: Row[] = places.map((place, idx) => ({
          key: `${place.path}#${place.at}#${idx}`,
          title: noteTitle(place.path),
          under: { words: { zh: place.line, en: place.line } },
        }));
        show(rows);
      });
      return () => { stopped = true; };
    },
  };

  return { findPlaces, detailPart };
}
