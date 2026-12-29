import type { App, Events } from "obsidian";
import { Refusal, type Clock } from "../../kernel/index.ts";
import { themeChanged, themeFiles, type ThemeFile, type Themes } from "../../contracts/services.ts";
import { switchTheme, type BorrowedReport } from "../borrowed.ts";

const words = {
  unwritten: {
    zh: "主题文件没能写进去，所以什么都没有改变。请检查剩余空间，以及 Obsidian 能不能写入仓库的设置文件夹，然后再试一次。",
    en: "The files of the theme could not be written, so nothing has changed. Check the free space and whether Obsidian may write into the settings folder of this vault, then try again.",
  },
  halfWritten: {
    zh: "主题文件只写了一部分，Orbit 下次启动时会补全。请先检查剩余空间。",
    en: "The files of the theme were written only in part. Orbit completes them when it starts again. Check the free space first.",
  },
  unworn: {
    zh: "Obsidian 没有换上这个主题，所以窗口保持原样。可以在 Obsidian 的设置 → 外观里看看主题是不是被停用了。",
    en: "Obsidian did not put the theme on, so the window stays as it was. See in Obsidian's settings, under Appearance, whether themes are switched off.",
  },
};
/** Obsidian loads a theme a tenth of a second after it was chosen. */
const patience = 3_000;
const partOf = (path: string) => path + ".part";

export function createObsidianThemes({ app, borrowed, clock, emit, signal }: {
  readonly app: Pick<App, "vault" | "workspace">;
  readonly borrowed: BorrowedReport;
  readonly clock: Pick<Clock, "wait">;
  readonly emit: (signal: typeof themeChanged, theme: string | null) => void;
  readonly signal: AbortSignal;
}): Themes {
  const { vault, workspace } = app, { adapter } = vault, home = vault.configDir + "/themes";
  const config = (key: string) => borrowed.read("vaultConfig", vault => vault.getConfig(key));
  const worn = () => borrowed.read("customCss", css => css.theme) ?? (borrowed.has("vaultConfig") ? String(config("cssTheme") ?? "") : null);

  let last = worn();
  const tell = () => {
    const now = worn();
    if (now === last) return;
    last = now;
    emit(themeChanged, now);
  };
  /** The style sheet changes a moment later, and not at all if it was changed back by then or lacks its files. The configuration says it at once. */
  const heard = workspace.on("css-change", tell), named = (vault as Events).on("config-changed", key => { if (key === "cssTheme") tell(); });
  signal.addEventListener("abort", () => { workspace.offref(heard); vault.offref(named); }, { once: true });

  const textOf = async (path: string) => await adapter.exists(path) ? adapter.read(path) : null;
  const drop = async (path: string) => { if (await adapter.exists(path)) await adapter.remove(path); };
  /** The copy beside a file is there only while it is written. If Obsidian ended then, the file holds the beginning of it. */
  const whole = async (path: string) => {
    const text = await textOf(path), copy = text === null ? null : await textOf(partOf(path));
    return text !== null && copy !== null && text.length < copy.length && copy.startsWith(text) ? null : text;
  };

  /** Obsidian names the theme at once and loads it later; it doesn't load one that it holds back. */
  const isOn = (theme: string) => borrowed.read("customCss", css => css.loadedTheme === undefined || css.loadedTheme === theme) ?? true;
  const comesOn = async (theme: string) => {
    if (isOn(theme)) return true;
    const waiting = new AbortController();
    const change = workspace.on("css-change", () => queueMicrotask(() => { if (isOn(theme)) waiting.abort(); }));
    try { await clock.wait(patience, AbortSignal.any([waiting.signal, signal])); } finally { workspace.offref(change); }
    return isOn(theme);
  };

  return {
    get worn() { return worn(); },
    get accent() { const color = config("accentColor"); return typeof color === "string" && color ? color : null; },
    get chosen() {
      const snippets = config("enabledCssSnippets");
      return !borrowed.has("vaultConfig") || Boolean(worn() || config("accentColor") || Array.isArray(snippets) && snippets.length);
    },
    has: async theme => theme === "" || await adapter.exists(`${home}/${theme}/manifest.json`) && await adapter.exists(`${home}/${theme}/theme.css`) || adapter.exists(`${home}/${theme}.css`),
    read: async theme => ({ "theme.css": await whole(`${home}/${theme}/theme.css`), "manifest.json": await whole(`${home}/${theme}/manifest.json`) }),
    async write(theme, files) {
      const folder = `${home}/${theme}`, made: string[] = [], before = new Map<string, string | null>();
      const takeBack = async () => {
        for (const [path, text] of [...before].reverse()) if (text === null) await drop(path); else await adapter.write(path, text);
        for (const path of before.keys()) await drop(partOf(path));
        for (const one of made.reverse()) await adapter.rmdir(one, false);
      };
      try {
        for (const one of [home, folder]) if (!await adapter.exists(one)) { await adapter.mkdir(one); made.push(one); }
        for (const file of themeFiles) {
          const text = files[file], path = `${folder}/${file}`;
          if (text === undefined) continue;
          before.set(path, await textOf(path));
          await adapter.write(partOf(path), text);
          await adapter.write(path, text);
          await drop(partOf(path));
        }
      } catch (cause) {
        const back = await takeBack().then(() => true, () => false);
        throw new Refusal("failed", back ? words.unwritten : words.halfWritten, { cause: String(cause) });
      }
      return takeBack;
    },
    async wear(theme) {
      const before = worn();
      await switchTheme(borrowed, theme);
      if (!await comesOn(theme)) {
        await switchTheme(borrowed, before ?? "");
        throw new Refusal("failed", words.unworn);
      }
      tell();
    },
  };
}
