import { openDraftsDialog, type DraftSnapshot } from "../../../../src/modules/editor/drafts-dialog.ts";
import { state, type Screens, type Words } from "../../../../src/ui/index.ts";
import { pageHost } from "../../../ui/gallery/host.ts";
import themes from "../../../ui/host/themes.json" with { type: "json" };

export function start() {
  const asked = new URLSearchParams(location.search), get = (name: string, normal: string) => asked.get(name) ?? normal;
  const lang = get("lang", "zh") as "zh" | "en", theme = get("look", "orbit-light"), empty = asked.has("empty");
  document.body.className = `theme-${theme.endsWith("-dark") ? "dark" : "light"} mod-macos`;
  document.body.style.cssText = Object.entries((themes as Record<string, Record<string, string>>)[theme] ?? {}).map(([key, value]) => `${key}:${value}`).join(";");
  document.body.style.setProperty("--font-text-size", `${get("size", "16")}px`);

  const around = pageHost(lang), { host } = around;
  const now = host.clock.now();
  const seed: readonly DraftSnapshot[] = empty ? [] : [
    {
      key: JSON.stringify(["comment", "thread-harbour"]),
      module: "comment",
      parts: ["comment", "thread-harbour"],
      preview: lang === "zh" ? "冬季泊位费按船长折半计算，需再核对一下东侧码头的说明。" : "Winter berth fees are halved by length; let us double-check the east pier note.",
      text: lang === "zh" ? "冬季泊位费按船长折半计算，需再核对一下东侧码头的说明。" : "Winter berth fees are halved by length; let us double-check the east pier note.",
      picks: [],
      lapsed: null,
      base: null,
      sending: null,
      question: null,
      updatedAt: new Date(now - 12 * 60_000).toISOString(),
    },
    {
      key: JSON.stringify(["chat", "session-tide"]),
      module: "chat",
      parts: ["chat", "session-tide"],
      preview: lang === "zh" ? "帮我把十二月潮汐表里缺测的三天标出来，再补一份说明。" : "Mark the three missing days in the December tide log and add a short note.",
      text: lang === "zh" ? "帮我把十二月潮汐表里缺测的三天标出来，再补一份说明。" : "Mark the three missing days in the December tide log and add a short note.",
      picks: [],
      lapsed: null,
      base: null,
      sending: null,
      question: null,
      updatedAt: new Date(now - 3 * 3_600_000).toISOString(),
    },
    {
      key: JSON.stringify(["task", "task-missing"]),
      module: "task",
      parts: ["task", "task-missing"],
      preview: lang === "zh" ? "把 36 张实拍图的比例尺统一成 2 厘米，并补充拍摄潮位。" : "Set one 2 cm scale across all 36 photographs and record the tide.",
      text: lang === "zh" ? "把 36 张实拍图的比例尺统一成 2 厘米，并补充拍摄潮位。" : "Set one 2 cm scale across all 36 photographs and record the tide.",
      picks: [],
      lapsed: null,
      base: null,
      sending: null,
      question: null,
      updatedAt: new Date(now - 2 * 86_400_000).toISOString(),
    },
  ];
  const entries = state<readonly DraftSnapshot[]>(seed);
  const opened: string[] = [];
  const places: Readonly<Record<string, Words>> = {
    "comment:thread-harbour": ["评论 · 港口停泊指南", "Comment · Harbour guide"],
    "chat:session-tide": ["对话 · AlphainO", "Chat · AlphainO"],
  };
  const ui = { host, here: host.home } as unknown as Pick<Screens, "host" | "here">;
  const openDialogNow = () => openDraftsDialog(ui, {
    entries,
    placeOf(entry) {
      return places[`${entry.parts[0]}:${entry.parts[1]}`] ?? null;
    },
    async open(entry) {
      if (entry.parts[1] === "task-missing") return false;
      opened.push(entry.key);
      return true;
    },
    async remove(entry) {
      entries.value = entries.peek().filter(item => item.key !== entry.key);
    },
    async restore(entry) {
      entries.value = [entry, ...entries.peek().filter(item => item.key !== entry.key)];
    },
  });
  const bench = { host, errors: around.errors, entries, opened, reopen: openDialogNow };
  Object.assign(window, { bench });
  openDialogNow();
  return bench;
}
export type DraftsBench = ReturnType<typeof start>;
