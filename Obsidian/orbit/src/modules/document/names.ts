import { nameProblems, type FileRegister } from "../../contracts/document.ts";
import { files, filesChanged, type Context, type Eye, type Files } from "../../kernel/index.ts";
import { parentOf } from "../../shared/paths.ts";
import type { ScopeController } from "./scope.ts";

type Problem = keyof typeof nameProblems;
const reserved = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i;
const bytes = new TextEncoder();
const portable = (path: string) => path.normalize("NFC").toUpperCase();

function problem(title: string): Problem | null {
  if (!title.trim()) return "empty";
  if (!title.isWellFormed() || /[\\/:*?"<>|\x00-\x1f]/.test(title)) return "character";
  if (/[. ]$/.test(title)) return "ending";
  if (reserved.test(title)) return "reserved";
  if (bytes.encode(title + ".md").length > 255) return "long";
  return null;
}

export function noteNames(context: Context, scope: ScopeController, register: FileRegister) {
  let names: Promise<Map<string, string>> | undefined;
  context.hear(filesChanged, change => {
    if (change.moved.length || change.files.some(file => file.is !== "changed")) names = undefined;
  });

  async function existing(vault: Files) {
    const paths = new Map<string, string>();
    let seen = 0;
    for (const { path } of vault.all()) {
      if (++seen % 256 === 0) await context.work.breathe();
      if (/\.md$/i.test(path)) paths.set(portable(path), path);
    }
    return paths;
  }

  return async ({ title, path: place = "" }: { title: string; path?: string | undefined }, eye: Eye, retry = false) => {
    const no = (problem: Problem) => ({ path: null, problem });
    const stem = title.replace(/\.md$/i, "").normalize("NFC");
    const why = problem(stem);
    if (why) return no(why);
    const vault = context.use(files);
    let folder = place.replace(/\/$/, "");
    if (folder) {
      if (folder.split("/").some(part => !part || part === "." || part === ".." || /[\\:\0]/.test(part))) return no("no-folder");
      if (register.privacy(folder, eye) !== "shared" && !eye.readPrivate()) return no("no-folder");
      const entry = vault.get(folder);
      if (!entry) return no("no-folder");
      folder = entry.folder ? entry.path : parentOf(entry.path);
    }
    const path = (folder ? folder + "/" : "") + stem + ".md";
    if (path.length > 1_000) return no("long");
    if (!scope.check(path, eye).reads || (register.privacy(path, eye) !== "shared" && !eye.readPrivate())) return no("left-alone");
    let index: Map<string, string>;
    do {
      const snapshot = names ??= existing(vault);
      index = await snapshot;
      eye.signal.throwIfAborted();
      if (snapshot === names) break;
    } while (true);
    const exact = vault.get(path), key = portable(path);
    const conflict = index.get(key);
    if ((exact && (!retry || exact.folder)) || (conflict && (!retry || conflict !== path))) return no("taken");
    return { path, problem: null, made: () => index.set(key, path) };
  };
}
