import { surroundings, surroundingsChanged, themeChanged, themes as host, type ThemeFile } from "../../contracts/services.ts";
import { looks, orbitTheme, setLook, updateLook } from "../../contracts/ui.ts";
import type { Caller, Context, Line, Lines, Look, Reach, Words } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { due } from "./files.ts";
import { samples, version } from "./theme.ts";

const words = {
  says: { zh: "窗口使用{look}。", en: "The window wears {look}." },
  name: { zh: "窗口的外观", en: "Look of the window" },
  orbit: { zh: "Orbit 的外观", en: "Orbit's own look" },
  both: { zh: "Orbit 的外观，有浅色和深色", en: "Orbit's own look, light and dark" },
  plain: { zh: "Obsidian 自带的外观", en: "Obsidian's own look" },
  themed: { zh: "主题“{name}”", en: "the theme “{name}”" },
  back: { zh: "我的主题“{name}”", en: "My theme “{name}”" },
  kept: {
    zh: "主题文件夹 Orbit 里的 {files} 是你改过的，更新不会替换它。想用回原来的，请删除这个文件夹，再选一次 Orbit 的外观。",
    en: "You have changed {files} in the theme folder Orbit, so updates leave it alone. To get the original back, delete that folder and choose Orbit's look again.",
  },
} satisfies Record<string, Words>;
const fill = ({ zh, en }: Words, name: string, value: string): Words => ({ zh: zh.replace(`{${name}}`, value), en: en.replace(`{${name}}`, value) });
const keptWords = (kept: readonly ThemeFile[]): Words => ({ zh: words.kept.zh.replace("{files}", kept.join("、")), en: words.kept.en.replace("{files}", kept.join(" and ")) });

export function lookOf(context: Context) {
  const themes = context.use(host), around = context.use(surroundings), ui = context.use(screens);
  const own = (look: Look) => look.get(looks, "here")?.own ?? "";
  const oneByOne = <T>(work: (turn: Caller) => Promise<T>, from?: Caller) => context.work.run({ keys: ["look"], lane: "now", ...from && { from, signal: from.signal } }, work);

  const renew = async () => {
    const { write, kept } = due(await themes.read(orbitTheme)), missing = Object.keys(write).length > 0;
    return { kept, takeBack: missing ? await themes.write(orbitTheme, write) : undefined };
  };
  const remember = async (turn: Caller, theme: string) => { if (own(context) !== theme) await turn.call(updateLook, { own: theme }); };

  const set: Reach<{ readonly look: "orbit" | "own" }, { before: "orbit" | "own"; theme: string; kept: readonly ThemeFile[] }, never> = {
    run: ({ look }, turn) => oneByOne(async () => {
      const { worn } = themes, theme = worn ?? "", before = theme === orbitTheme ? "orbit" : "own";
      if (look === "own") {
        const mine = own(turn);
        if (before === "orbit" || worn === null) await themes.wear(await themes.has(mine) ? mine : "");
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
      const { worn, chosen, accent } = themes, wearsOurs = worn === orbitTheme, mine = wearsOurs ? own(stay) : worn ?? "";
      const look: Line = { kind: "says", id: "ui.look", says: words.says, places: { look: {
        now: wearsOurs ? "orbit" : "own", name: words.name, ...!wearsOurs && !chosen && { offer: "orbit" },
        choose: [
          { id: "own", words: mine ? fill(words.themed, "name", mine) : words.plain, caption: mine ? fill(words.back, "name", mine) : words.plain, act: { by: setLook, input: { look: "own" } }, ...!wearsOurs && { sample: "now" } },
          { id: "orbit", words: words.orbit, caption: words.both, act: { by: setLook, input: { look: "orbit" } }, sample: { ...samples[around.dark ? "dark" : "light"], ...accent && { "--interactive-accent": accent } } },
        ],
      } } };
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
