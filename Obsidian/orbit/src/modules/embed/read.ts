import { getOutline, type ManagedNotes } from "../../contracts/docmodel.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import type { getLink, ItemInNote, listItems } from "../../contracts/embed.ts";
import { files, Refusal, type Context, type Eye, type Key, type Look, type Of, type Stop } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { findItemLinks, itemTitle, paperItemText } from "../../shared/item-link.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { apply } from "../../shared/markdown/text.ts";
import { screens } from "../../ui/index.ts";
import { sharedEye, type KnownItems } from "./known.ts";

const MAX_LIST = 500;
const NO_NOTE = { zh: "没有这篇笔记。", en: "There is no such note." };

export function createReader(context: Context, known: KnownItems, getManaged: () => ManagedNotes | undefined) {
  let register: FileRegister | undefined;
  let loadRegister: (() => Promise<FileRegister>) | undefined;
  context.defer(context.items(fileRegister, items => {
    register = items[0]?.code;
    loadRegister = items[0] ? () => items[0]!.load().then(code => { register = code; return code; }) : undefined;
    if (!register && loadRegister) void loadRegister().catch(() => {});
  }));

  const ensureRegister = async (): Promise<FileRegister | undefined> => {
    if (register) return register;
    if (!loadRegister) return undefined;
    try { return await loadRegister(); } catch { return undefined; }
  };

  const mayRead = (path: string, eye: Look): boolean => {
    const priv = register?.privacy(path, eye) ?? "unknown";
    return priv === "shared" || eye.readPrivate();
  };

  const isPrivatePath = (path: string, eye: Look): boolean => register?.privacy(path, eye) === "private";

  const isPrivatePathAsync = async (path: string, eye: Look): Promise<boolean> => {
    const current = await ensureRegister();
    return current?.privacy(path, eye) === "private";
  };

  const watchPrivacy = (listener: () => void): Stop => {
    let stopped = false;
    let stop: Stop | undefined;
    const attach = (current: FileRegister | undefined) => {
      if (stopped || !current) return;
      stop?.();
      stop = current.watch(listener);
    };
    if (register) attach(register);
    else void ensureRegister().then(current => {
      if (stopped || !current) return;
      attach(current);
      listener();
    });
    return () => {
      stopped = true;
      stop?.();
    };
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
    const all = findItemLinks(tree, known.blocks).filter(one => !input.at || one.at === input.at);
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
        old: entry.is === "here" && found.label.trim() !== "" && found.label.trim() !== itemTitle(entry.title),
      });
    }
    void getManaged;
    return { since, items, left };
  };

  const get = async (input: Of<typeof getLink["input"]>, eye: Eye): Promise<Of<typeof getLink["output"]>> => {
    const form = input.as ?? "link";
    const entry = await known.snapshot(input.item, eye);
    const label = entry.title || input.item;
    return {
      item: input.item,
      title: entry.title,
      state: entry.state,
      says: entry.says,
      is: entry.is,
      markdown: known.markdown(input.item, label, form),
    };
  };

  const onPaper = async (item: Key, eye: Look, day: string): Promise<string> => {
    const entry = await known.snapshot(item, eye);
    const lang = context.say({ zh: "zh", en: "en" }) === "zh" ? "zh" : "en";
    if (entry.is === "unknown" || entry.is === "on-its-way") return lang === "zh" ? "未知条目" : "Unknown item";
    if (entry.is === "deleted") return paperItemText(entry.title || item, lang === "zh" ? "已删除" : "Deleted", day, lang);
    return paperItemText(entry.title || item, entry.state, day, lang);
  };

  const prepareForExport = async (path: string, text: string): Promise<string> => {
    if (!text.includes("obsidian://")) return text;
    const shared = sharedEye(context);
    const current = await ensureRegister();
    if (current && current.privacy(path, shared) === "private") return text;
    const tree = parse(text);
    const links = findItemLinks(tree);
    if (!links.length) return text;
    const day = localDay(context.now());
    const cache = new Map<Key, Promise<string>>();
    const edits: { readonly from: number; readonly to: number; readonly insert: string }[] = [];
    for (const found of links) {
      let pending = cache.get(found.item);
      if (!pending) {
        pending = onPaper(found.item, shared, day);
        cache.set(found.item, pending);
      }
      const paper = await pending;
      const inCell = tree.blockAt(found.from)?.kind === "cell";
      edits.push({ from: found.from, to: found.to, insert: inCell ? paper.replaceAll("|", "\\|") : paper });
    }
    return apply(text, edits);
  };

  return { list, get, onPaper, prepareForExport, resolvePath, readText, mayRead, isPrivatePath, isPrivatePathAsync, watchPrivacy };
}
