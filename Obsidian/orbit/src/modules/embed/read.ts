import { getOutline, type ManagedNotes } from "../../contracts/docmodel.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import type { getLink, ItemInNote, listItems } from "../../contracts/embed.ts";
import { files, Refusal, type Context, type Eye, type Key, type Look, type Of, type Stop } from "../../kernel/index.ts";
import { findItemLinks, paperItemText, supportsLiveBlock, writeItemMarkdown } from "../../shared/item-link.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { screens } from "../../ui/index.ts";
import type { KnownItems } from "./known.ts";

const MAX_LIST = 500;
const NO_NOTE = { zh: "没有这篇笔记。", en: "There is no such note." };
const NO_BLOCK = { zh: "这种条目没有实时块。", en: "This kind of item has no live block." };

export function createReader(context: Context, known: KnownItems, getManaged: () => ManagedNotes | undefined) {
  let register: FileRegister | undefined;
  context.defer(context.items(fileRegister, items => {
    register = items[0]?.code;
    if (!register && items[0]) void items[0].load().then(code => { register = code; });
  }));

  const mayRead = (path: string, eye: Look): boolean => {
    const priv = register?.privacy(path, eye) ?? "unknown";
    return priv === "shared" || eye.readPrivate();
  };

  const resolvePath = (asked: string, eye: Look): string => {
    const store = context.has(files) ? context.use(files) : undefined;
    if (asked.startsWith("file:")) {
      const state = register?.about(asked as FileKey, eye);
      if (state?.is === "here" && mayRead(state.path, eye)) return state.path;
      throw new Refusal("no-note", NO_NOTE);
    }
    const clean = asked.trim().replaceAll("\\", "/").replace(/^\.?\/+/, "").normalize("NFC");
    const info = store?.get(clean) ?? store?.get(/\.md$/i.test(clean) ? clean : clean + ".md");
    if (!info || info.folder || !mayRead(info.path, eye)) throw new Refusal("no-note", NO_NOTE);
    return info.path;
  };

  const readVersion = (path: string): Promise<string> => new Promise(resolve => {
    let settled = false;
    let stop: Stop | undefined;
    const done = (v: string) => {
      if (settled) return;
      settled = true;
      void Promise.resolve().then(() => stop?.());
      resolve(v);
    };
    try {
      stop = context.answer(getOutline, { file: path }, out => done(out.version), () => done(""));
    } catch {
      done("");
    }
  });

  const readText = async (path: string): Promise<string | null> => {
    if (context.has(screens)) {
      const open = await context.use(screens).notes.text(path);
      if (open !== null) return open;
    }
    const store = context.has(files) ? context.use(files) : undefined;
    if (!store?.get(path)) return null;
    try { return await store.read(path); } catch { return null; }
  };

  const list = async (input: Of<typeof listItems["input"]>, eye: Eye): Promise<Of<typeof listItems["output"]>> => {
    const path = resolvePath(input.file, eye);
    const text = await readText(path);
    if (text === null) throw new Refusal("no-note", NO_NOTE);
    const since = (await readVersion(path)) || "v0";
    const tree = parse(text);
    const all = findItemLinks(tree).filter(one => !input.at || one.at === input.at);
    const shown = all.slice(0, MAX_LIST);
    const left = Math.max(0, all.length - shown.length);
    const cache = new Map<Key, ReturnType<KnownItems["snapshot"]>>();
    const items: ItemInNote[] = [];

    for (const found of shown) {
      let pending = cache.get(found.item);
      if (!pending) {
        pending = known.snapshot(found.item, eye);
        cache.set(found.item, pending);
      }
      const entry = await pending;
      items.push({
        item: found.item,
        title: entry.title,
        state: entry.state,
        says: entry.says,
        is: entry.is,
        at: found.at,
        as: found.form,
        words: found.label,
        old: entry.is === "here" && found.form !== "block" && found.label.trim() !== "" && found.label.trim() !== entry.title.trim(),
      });
    }
    void getManaged;
    return { since, items, left };
  };

  const get = async (input: Of<typeof getLink["input"]>, eye: Eye): Promise<Of<typeof getLink["output"]>> => {
    const form = input.as ?? "link";
    if (form === "block" && !supportsLiveBlock(input.item)) {
      throw new Refusal("no-block", NO_BLOCK);
    }
    const entry = await known.snapshot(input.item, eye);
    const label = entry.title || input.item;
    return {
      item: input.item,
      title: entry.title,
      state: entry.state,
      says: entry.says,
      is: entry.is,
      markdown: writeItemMarkdown(input.item, label, form),
    };
  };

  const onPaper = async (item: Key, eye: Eye, day: string): Promise<string> => {
    const entry = await known.snapshot(item, eye);
    const lang = context.say({ zh: "zh", en: "en" }) === "zh" ? "zh" : "en";
    if (entry.is === "unknown") return lang === "zh" ? "未知条目" : "Unknown item";
    if (entry.is === "deleted") return paperItemText(entry.title || item, lang === "zh" ? "已删除" : "Deleted", day, lang);
    return paperItemText(entry.title || item, entry.state, day, lang);
  };

  return { list, get, onPaper, resolvePath, readText, mayRead };
}
