import { limits, openSearch, rebuildIndex, searchMoved, searchStatus, searchView, type searchModule } from "../../contracts/search.ts";
import { Refusal, type Context, type Implementation, type Lines, type Of } from "../../kernel/index.ts";
import { screens, toast, type Screens } from "../../ui/index.ts";
import { showPlace } from "./place.ts";

type Asked = Of<typeof openSearch.input>;

function selectionWords(text: string): string {
  if (!/[\[\]()"\\/:]|(?:^|\s)-|\bOR\b/.test(text)) return text.slice(0, limits.words);
  let quoted = '"';
  for (const char of text) {
    const next = char === '"' || char === "\\" ? "\\" + char : char;
    if (quoted.length + next.length >= limits.words) break;
    quoted += next;
  }
  return quoted + '"';
}

export async function showSearch(ui: Screens, { with: which, ...ask }: Asked) {
  if (ask.words === undefined) {
    const picked = ui.notes.picked();
    if (picked && (!ask.path || ask.path === picked.path)) {
      const selected = picked.spans.map(({ from, to }) => picked.text.slice(from, to)).join(" ").trim();
      if (selected) {
        if (ask.path === picked.path) delete ask.path;
        ask.words = which === "obsidian" ? selected.slice(0, limits.words) : selectionWords(selected);
      }
    }
  }
  if (which === "obsidian") {
    if (!ui.searchVault) throw new Refusal("off", { zh: "请启用 Obsidian 的搜索插件。", en: "Turn on Obsidian’s Search plugin." });
    await ui.searchVault(ask.words ?? "");
  } else await ui.open(searchView, ask);
}

export function door(context: Context, closed: (path: string) => boolean): Pick<Implementation<typeof searchModule>["operations"], "openSearch" | "openPlace"> {
  return {
    async openSearch(input, { by }) {
      const ui = context.use(screens);
      if (!by.agent) {
        await showSearch(ui, input);
        return { shown: "here" };
      }
      toast(ui.here, {
        key: "search.offer", arrives: true, text: ["Agent 想给你看搜索结果。", "Your agent has a search to show you."],
        action: { label: ["查看", "Show"], onPress: () => showSearch(ui, { ...input, words: input.words ?? "" }) },
      });
      return { shown: "offered" };
    },
    async openPlace(input, { by }) {
      const open = () => showPlace(context, input, closed);
      if (!by.agent) return { shown: "here", exact: await open() };
      toast(context.use(screens).here, {
        key: "search.offer", arrives: true, text: ["Agent 想给你看找到的位置。", "Your agent found a passage to show you."],
        action: { label: ["打开", "Open"], onPress: open },
      });
      return { shown: "offered", exact: false };
    },
  };
}

const tones = { resting: "off", reading: "busy", ready: "good", failed: "warn" } as const;

export const indexState: Lines = (stay, show) => {
  const update = () => {
    void stay.call(searchStatus, {}).then(({ out }) => {
      if (stay.signal.aborted) return;
      const { notes: { read, all }, state, meaning } = out;
      show([{
        kind: "state", id: "search.state", tone: tones[state],
        name: { zh: `搜索索引：${searchStatus.output.fields.state.options[state].zh}`, en: `Search index: ${searchStatus.output.fields.state.options[state].en}` },
        says: meaning
          ? { zh: `已读入 ${read}/${all} 篇 · 语义 ${meaning.ready}/${meaning.all}`, en: `Indexed ${read}/${all} · Meaning ${meaning.ready}/${meaning.all}` }
          : { zh: `已读入 ${read}/${all} 篇笔记`, en: all === 1 ? `${read} of 1 note read` : `${read} of ${all} notes read` },
        act: { by: rebuildIndex, input: {}, name: rebuildIndex.name },
      }]);
    }, error => {
      if (!stay.signal.aborted) show([{ kind: "todo", id: "search.error", says: error instanceof Refusal ? error.says : searchStatus.output.fields.state.options.failed }]);
    });
  };
  stay.on(searchMoved, update);
  update();
};
