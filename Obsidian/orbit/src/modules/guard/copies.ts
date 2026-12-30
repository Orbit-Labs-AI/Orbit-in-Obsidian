import { copyBrowser, listKept, restoreKept, showKept, type Version } from "../../contracts/guard.ts";
import { Refusal, type Draw, type Gesture, type Of } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, confirm, Excerpt, fill, h, lastPress, list, LoadingState, mount, pair,
  PlainField, SettingIntro, SettingSheet, state, toast, type From, type RowStay, type Words,
} from "../../ui/index.ts";

type Copies = Of<typeof listKept.output> & { readonly offset: number };
type Preview = Pick<Of<typeof showKept.output>, "info" | "text">;
const show: Words = ["显示副本", "Show copies"];
const back: Words = ["返回列表", "Back to copies"];
const more: Words = ["更早的副本", "Older copies"];
const newer: Words = ["较新的副本", "Newer copies"];

function refusal(error: unknown): Words {
  if (error instanceof Refusal) {
    if (error.code === "missing") return ["这份副本已不在本机，请刷新列表。", "This copy is no longer on this device. Refresh the list."];
    if (error.code === "conflict") return ["请先保存并关闭这篇笔记，再恢复。", "Save and close the note before restoring it."];
  }
  return ["无法完成操作。请检查本机存储后重试。", "Could not complete this action. Check device storage and try again."];
}

export const browseCopies: Draw = (screen, stay) => {
  mount(screen, stay, ({ life, ground }) => {
    const pressed = lastPress(screen.el, life);
    const position: RowStay = { current: null, top: null, focused: false };
    const page = state<Copies | null>(null), preview = state<Preview | null>(null), query = state("");
    const busy = state(false), problem = state<Words | null>(null);
    const act = async (event: unknown, run: (press: Gesture) => Promise<void>) => {
      if (busy.peek() || screen.signal.aborted) return;
      const press = screen.pressed(event);
      if (!press) {
        problem.value = ["请在这个窗口中点按按钮。", "Use the button in this window."];
        return;
      }
      busy.value = true;
      problem.value = null;
      try { await run(press); }
      catch (error) { if (!screen.signal.aborted) problem.value = refusal(error); }
      finally { busy.value = false; }
    };
    const load = (offset: number) => ({ event }: From) => act(event, async press => {
      const { out } = await stay.call(listKept, { offset }, { press });
      if (screen.signal.aborted) return;
      position.top = position.current = null;
      position.focused = false;
      page.value = { ...out, offset };
      query.value = "";
    });
    const select = ({ id }: Version) => act(pressed(), async press => {
      const { out: { info, text } } = await stay.call(showKept, { id }, { press });
      if (!screen.signal.aborted) preview.value = { info, text };
    });
    const restore = (info: Version) => ({ event }: From) => act(event, async press => {
      await stay.call(restoreKept, { id: info.id }, { press });
      if (screen.signal.aborted) return;
      toast(ground, { text: ["已恢复文件。", "File restored."] });
      screen.close();
    });
    return () => {
      if (busy.value) return h(LoadingState, {});
      const error = problem.value && h(AlertBar, { tone: "warn", text: problem.value });
      const data = page.value, chosen = preview.value;
      if (!data) return h(SettingSheet, { act: h(Button, { label: show, tone: "main", onPress: load(0) }) },
        h(SettingIntro, { text: ["显示本机保留的文件名和路径。选中副本即可预览，不会更改文件。", "Show the names and paths of files kept on this device. Select a copy to preview it without changing the file."] }), error);

      const locale = ground.host.language.value === "zh" ? "zh-CN" : "en";
      const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium" });
      const details = (info: Version) => fill(["{date} · {n} 字节", info.bytes === 1 ? "{date} · {n} byte" : "{date} · {n} bytes"], {
        date: date.format(new Date(info.at)), n: info.bytes.toLocaleString(locale),
      });
      if (chosen) {
        const { info, text } = chosen, when = details(info);
        return h(SettingSheet, {
          beside: h(Button, { label: back, icon: "arrow-left", onPress: () => { preview.value = null; problem.value = null; } }),
          act: h(Button, { label: ["恢复", "Restore"], icon: "history", onPress: confirm({
            title: ["恢复这份副本？", "Restore this copy?"], items: [info.path, when[locale === "en" ? 1 : 0]],
            says: ["Orbit 会先保留当前文件，再用副本的全部内容替换它。", "Orbit will keep the current file first, then replace it with the complete copy."],
            act: { label: ["恢复文件", "Restore file"], onPress: restore(info) },
          }) }),
        },
        h(SettingIntro, { text: asWritten(info.path), lead: true }), h(SettingIntro, { text: when }),
        text === null ? h(SettingIntro, { text: ["这份副本没有可显示的文本预览。", "No plain-text preview is available for this copy."] })
          : text === "" ? h(SettingIntro, { text: ["文件为空。", "This file is empty."] })
            : h(Excerpt, { label: ["副本预览", "Copy preview"], text }),
        text && new TextEncoder().encode(text).length < info.bytes && h(SettingIntro, { text: ["预览仅显示文件开头。", "Only the start of this file is shown."] }),
        error);
      }
      const search = query.value.trim().toLowerCase(), next = data.offset + data.versions.length;
      return [
        error,
        data.versions.length > 0 && h(PlainField, { label: ["按路径筛选本页", "Filter this page by path"],
          placeholder: ["文件名或文件夹", "File or folder"], icon: "search", value: query, kind: "words", clearable: true }),
        list({
          label: pair(copyBrowser.name), place: copyBrowser.id, facts: [], stay: position,
          rows: data.versions.filter(item => item.path.toLowerCase().includes(search)),
          id: item => item.id, name: item => item.path, more: details, onOpen: select,
          empty: search ? ["本页没有匹配的副本。", "No matches on this page."] : ["本机没有保留的副本。", "No copies are kept on this device."],
        }),
        h(ActionRow, { label: pair(copyBrowser.name) },
          data.offset > 0 && h(Button, { label: newer, icon: "arrow-left", onPress: load(Math.max(0, data.offset - 100)) }),
          h(Button, { label: ["刷新", "Refresh"], icon: "refresh-cw", onPress: load(0) }),
          next < data.count && h(Button, { label: more, icon: "arrow-right", onPress: load(next) })),
      ];
    };
  });
};
