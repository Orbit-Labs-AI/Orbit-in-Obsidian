import { surroundings, surroundingsChanged, themeChanged, themes as host, type ThemeFile } from "../../contracts/services.ts";
import { lookPart, looks, orbitTheme, setLook, updateLook } from "../../contracts/ui.ts";
import type { Caller, Context, Language, Line, Lines, Look, Reach, Stay, Words } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { due } from "./files.ts";
import { samples, version } from "./theme.ts";

/** As scripts/settings/parts.jsonl has them: whole sentences, with the word that can be changed in braces. */
const says = {
  plain: { zh: "窗口使用 {Obsidian 的外观}。", en: "The window wears {Obsidian's look}." },
  theme: { zh: "窗口使用{主题“<text>”}。", en: "The window wears {the theme “<text>”}." },
  orbit: { zh: "窗口使用 {Orbit 的外观}。", en: "The window wears {Orbit's look}." },
} satisfies Record<string, Words>;
const about: Words = {
  zh: "选择窗口使用 Obsidian 当前的外观，还是 Orbit 的外观（有浅色和深色）。启用 Orbit 的外观不会删除或覆盖你原有的主题，可以随时换回。",
  en: "Choose between the current look of Obsidian and that of Orbit, which has a light and a dark side. Using Orbit's look never deletes or overwrites a theme of yours, and you can go back at any time.",
};
const captions = {
  plain: { zh: "Obsidian 的外观", en: "Obsidian's look" },
  theme: { zh: "我的主题“<text>”", en: "My theme “<text>”" },
  orbit: { zh: "Orbit 的外观", en: "Orbit's look" },
} satisfies Record<keyof typeof says, Words>;
const keptSays: Words = {
  zh: "主题文件夹 Orbit 里的 <text> 是你改过的，更新不会替换它。想用回原来的，请删除这个文件夹，再选一次 Orbit 的外观。",
  en: "You have changed <text> in the theme folder Orbit, so updates leave it alone. To get the original back, delete that folder and choose Orbit's look again.",
};
const each = ({ zh, en }: Words, change: (words: string, language: Language) => string): Words => ({ zh: change(zh, "zh"), en: change(en, "en") });
const write = (words: Words, text: string) => each(words, one => one.replace("<text>", () => text));
const keptWords = (kept: readonly ThemeFile[]) => each(keptSays, (one, language) => one.replace("<text>", kept.join(language === "zh" ? "、" : " and ")));
const wordOf = (sentence: Words) => each(sentence, one => /\{(.*)\}/.exec(one)![1]!);

export function lookOf(context: Context) {
  const themes = context.use(host), around = context.use(surroundings), ui = context.use(screens);
  const own = (look: Look) => look.get(looks, "here")?.own ?? "";
  const oneByOne = <T>(work: (turn: Caller) => Promise<T>, from?: Caller) => context.work.run({ keys: ["look"], lane: "now", ...from && { from, signal: from.signal } }, work);

  const renew = async () => {
    const { write, kept } = due(await themes.read(orbitTheme)), missing = Object.keys(write).length > 0;
    return { kept, takeBack: missing ? await themes.write(orbitTheme, write) : undefined };
  };
  const remember = async (turn: Caller, theme: string) => { if (own(context) !== theme) await turn.call(updateLook, { own: theme }); };

  let person: Stay | undefined;
  const changed = (before: "orbit" | "own") => {
    const after = themes.worn;
    toast(ui.host.home, {
      key: "ui.set-look", text: before === "own" ? ["已换成 Orbit 的外观。", "Switched to Orbit’s look."] : ["已换回自己的主题。", "Switched back to your theme."],
      action: { label: ["撤销", "Undo"], onPress: async ({ event }) => {
        if (themes.worn !== after || context.signal.aborted) return;
        const press = ui.pressed(event);
        await (person ??= ui.stay(context.signal)).call(setLook, { look: before }, press ? { press } : undefined);
      } },
    });
  };
  const set: Reach<{ readonly look: "orbit" | "own" }, { before: "orbit" | "own"; theme: string; kept: readonly ThemeFile[] }, never> = {
    run: ({ look }, turn) => oneByOne(async () => {
      const { worn } = themes, theme = worn ?? "", before = theme === orbitTheme ? "orbit" : "own";
      if (look === "own") {
        const mine = own(turn);
        if (before === "orbit" || worn === null) await themes.wear(await themes.has(mine) ? mine : "");
        if (before !== look) changed(before);
        return { before, theme, kept: [] };
      }
      const { kept, takeBack } = await renew();
      if (before === "own" || takeBack) try {
        if (before === "own" && worn !== null) await remember(turn, theme);
        await themes.wear(orbitTheme);
      } catch (error) {
        if ((error as { code?: string }).code !== "off") await takeBack?.();
        throw error;
      }
      if (before !== look) changed(before);
      return { before, theme, kept };
    }, turn),
  };

  /** The theme may have come here without its files, or with those of an older Orbit. */
  const settle = async (turn: Caller) => {
    if (themes.worn !== orbitTheme) return;
    const { kept, takeBack } = await renew();
    if (takeBack) await themes.wear(orbitTheme);
    if (!kept.length || context.get(looks, "here")?.told === version) return;
    await turn.call(updateLook, { told: version });
    const { zh, en } = keptWords(kept);
    toast(ui.host.home, { key: "ui.look", text: [zh, en], lasting: true });
  };
  /** Nobody waits for this work, so what goes wrong in it is said in the window. */
  const quietly = (work: (turn: Caller) => Promise<void>, from?: Caller) => oneByOne(work, from).catch((error: unknown) => { if (!context.signal.aborted) ui.host.report(error, ui.host.home); });

  const lines: Lines = (_, show) => {
    const end = new AbortController(), stay = ui.stay(end.signal);
    let kept: readonly ThemeFile[] = [];
    const draw = () => {
      const { worn, chosen, accent } = themes, wearsOurs = worn === orbitTheme, name = wearsOurs ? own(stay) : worn ?? "";
      const mine = name ? "theme" : "plain";
      const look: Line = { kind: "row", id: "ui.look", name: lookPart.name, what: about, control: {
        now: wearsOurs ? "orbit" : "own", name: lookPart.name, ...!wearsOurs && !chosen && { offer: "orbit" },
        choose: [
          { id: "own", words: name ? { zh: name, en: name } : { zh: "Obsidian", en: "Obsidian" }, caption: write(captions[mine], name), act: { by: setLook, input: { look: "own" } }, ...!wearsOurs && { sample: "now" } },
          { id: "orbit", words: { zh: "Orbit", en: "Orbit" }, caption: captions.orbit, act: { by: setLook, input: { look: "orbit" } }, sample: { ...samples[around.dark ? "dark" : "light"], ...accent && { "--interactive-accent": accent } } },
        ],
      } };
      show(kept.length ? [look, { kind: "says", id: "ui.look-kept", says: keptWords(kept), places: {} }] : [look]);
    };
    const follow = () => {
      draw();
      if (themes.worn === orbitTheme) void themes.read(orbitTheme).then(there => { kept = due(there).kept; if (!end.signal.aborted) draw(); }, error => { if (!end.signal.aborted) ui.host.report(error); });
      else kept = [];
    };
    stay.on(themeChanged, follow);
    stay.on(surroundingsChanged, draw);
    stay.live(looks, {}, draw);
    follow();
    return () => { end.abort(); };
  };

  return {
    set, lines,
    /** At each start the person's own theme is noted, for the way back also from a look that he picks in Obsidian itself. */
    begin() {
      context.hear(themeChanged, (_, turn) => quietly(settle, turn));
      context.work.once("begin", "soon", () => quietly(async turn => {
        const { worn } = themes;
        if (worn !== null && worn !== orbitTheme) await remember(turn, worn); else await settle(turn);
      }));
    },
  };
}
