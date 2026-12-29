import { beginStart, start } from "../../contracts/config.ts";
import { surroundings, surroundingsChanged, themeChanged, themes as host, type ThemeFile } from "../../contracts/services.ts";
import { lookPart, looks, orbitTheme, setLook, updateLook } from "../../contracts/ui.ts";
import type { Caller, Context, Language, Line, Lines, Look, Reach, Words } from "../../kernel/index.ts";
import { screens, toast, type Words as LineWords } from "../../ui/index.ts";
import { due } from "./files.ts";
import { samples, version } from "./theme.ts";

/** As scripts/settings/parts.jsonl has them: whole sentences, with the word that can be changed in braces. */
const says = {
  plain: { zh: "窗口使用 {Obsidian 自带的外观}。", en: "The window wears {Obsidian's own look}." },
  theme: { zh: "窗口使用{主题“<text>”}。", en: "The window wears {the theme “<text>”}." },
  orbit: { zh: "窗口使用 {Orbit 的外观}。", en: "The window wears {Orbit's own look}." },
} satisfies Record<string, Words>;
const captions = {
  plain: { zh: "Obsidian 自带的外观", en: "Obsidian's own look" },
  theme: { zh: "我的主题“<text>”", en: "My theme “<text>”" },
  orbit: { zh: "Orbit 的外观，有浅色和深色", en: "Orbit's own look, light and dark" },
} satisfies Record<keyof typeof says, Words>;
const keptSays: Words = {
  zh: "主题文件夹 Orbit 里的 <text> 是你改过的，更新不会替换它。想用回原来的，请删除这个文件夹，再选一次 Orbit 的外观。",
  en: "You have changed <text> in the theme folder Orbit, so updates leave it alone. To get the original back, delete that folder and choose Orbit's look again.",
};
const offerWords = {
  says: ["Orbit 有一套自己的外观。", "Orbit has a look of its own."],
  tryIt: ["试试看", "Try it"],
  applied: ["已换上 Orbit 的外观。", "Orbit's own look is on."],
  undo: ["撤销", "Undo"],
  failed: ["更换外观没有完成，可以再试一次。", "Could not change the look. You can try again."],
} satisfies Record<string, LineWords>;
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
  const remember = async (turn: Caller, theme: string, always = false) => { if (always || own(context) !== theme) await turn.call(updateLook, { own: theme }); };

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
  const startedBefore = async (turn: Caller): Promise<boolean> => {
    if (!turn.may(beginStart, { settings: [] }).yes) return false;
    const { out } = await turn.call(beginStart, { settings: [] });
    return out.again || Boolean(context.get(start, "here"));
  };
  const runLook = async (look: "orbit" | "own", event: unknown, ground: typeof ui.host.home) => {
    const step = new AbortController();
    const signal = AbortSignal.any([context.signal, step.signal]);
    try {
      const press = ui.pressed?.(event);
      return await ui.stay(signal).call(setLook, { look }, press ? { press } : undefined);
    } catch (error) {
      const says = (error as { readonly says?: Words }).says;
      if (!says) ui.host.report(error, ground);
      toast(ui.host.home, { key: "ui.look.offer", text: says ? [says.zh, says.en] : offerWords.failed, tone: "crit" });
      return null;
    } finally {
      step.abort();
    }
  };
  const offer = () => {
    toast(ui.host.home, {
      key: "ui.look.offer",
      text: offerWords.says,
      action: {
        label: offerWords.tryIt,
        onPress: async from => {
          const applied = await runLook("orbit", from.event, from.ground);
          if (!applied || applied.out.before === "orbit") return;
          toast(ui.host.home, {
            key: "ui.look.offer",
            text: offerWords.applied,
            action: {
              label: offerWords.undo,
              onPress: async undoFrom => { await runLook("own", undoFrom.event, undoFrom.ground); },
            },
          });
        },
      },
    });
  };

  const lines: Lines = (_, show) => {
    const end = new AbortController(), stay = ui.stay(end.signal);
    let kept: readonly ThemeFile[] = [];
    const draw = () => {
      const { worn, accent } = themes, wearsOurs = worn === orbitTheme, name = wearsOurs ? own(stay) : worn ?? "";
      const mine = name ? "theme" : "plain", sentence = write(says[wearsOurs ? "orbit" : mine], name);
      const look: Line = { kind: "says", id: "ui.look", says: each(sentence, one => one.replace(/\{.*\}/, "{look}")), places: { look: {
        now: wearsOurs ? "orbit" : "own", name: lookPart.name,
        choose: [
          { id: "own", words: wordOf(write(says[mine], name)), caption: write(captions[mine], name), act: { by: setLook, input: { look: "own" } }, ...!wearsOurs && { sample: "now" } },
          { id: "orbit", words: wordOf(says.orbit), caption: captions.orbit, act: { by: setLook, input: { look: "orbit" } }, sample: { ...samples[around.dark ? "dark" : "light"], ...accent && { "--interactive-accent": accent } } },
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
      const start = (session?: AbortSignal) => context.work.once("begin", "soon", () => quietly(async turn => {
        if (session?.aborted) return;
        const { worn } = themes, had = Boolean(context.get(looks, "here"));
        if (worn === null) return;
        if (worn === orbitTheme) {
          if (!had) await remember(turn, "", true);
          await settle(turn);
          return;
        }
        const seenBefore = had || await startedBefore(turn);
        await remember(turn, worn, !seenBefore);
        if (!seenBefore && !context.signal.aborted) offer();
      }));
      if (ui.whenAttached) context.defer(ui.whenAttached(start));
      else start();
    },
  };
}
