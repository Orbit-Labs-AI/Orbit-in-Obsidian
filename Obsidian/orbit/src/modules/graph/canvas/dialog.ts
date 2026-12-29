import { openNote } from "../../../contracts/detail.ts";
import { ensureFile } from "../../../contracts/document.ts";
import { createCanvas, graphLimits } from "../../../contracts/graph.ts";
import { tasks } from "../../../contracts/task.ts";
import { Refusal, type Draw, type Key } from "../../../kernel/index.ts";
import {
  ActionRow, asWritten, Button, Checkbox, derived, fill, h, mount, sentence, state, TextField,
  type From, type Words,
} from "../../../ui/index.ts";

const WORDS = {
  name: ["白板名称", "Canvas name"],
  defaultName: ["Orbit 任务", "Orbit tasks"],
  folder: ["文件夹（留空放在根目录）", "Folder (blank for vault root)"],
  folderHint: ["例如：工作/快照", "For example: Work/Snapshots"],
  items: ["要导出的条目（{chosen} / {total}）", "Items to export ({chosen} / {total})"],
  selectAll: ["全选", "Select all"],
  clear: ["清空", "Clear"],
  exportBtn: ["导出白板", "Export canvas"],
  cancel: ["取消", "Cancel"],
  done: ["已导出到 {path}", "Exported to {path}"],
  leftOutOne: ["已跳过 1 条仅自己可见的内容。", "Skipped 1 private item."],
  leftOut: ["已跳过 {n} 条仅自己可见的内容。", "Skipped {n} private items."],
  openCanvas: ["打开白板", "Open canvas"],
  capped: ["单次最多导出 200 项，其余条目已省略。", "At most 200 items can be exported at once; remaining items were omitted."],
  emptyChoice: ["请至少选择一项", "Choose at least one item"],
} as const satisfies Record<string, Words>;

interface CanvasDialogInput {
  readonly items?: readonly Key[];
}

export const drawCanvasDialog: Draw = (screen, stay) => {
  const input = (screen.input ?? {}) as CanvasDialogInput;
  const rawItems = Array.isArray(input.items) ? input.items : [];
  const capped = rawItems.length > graphLimits.canvas;
  const allKeys = rawItems.slice(0, graphLimits.canvas);

  mount(screen, stay, ({ ground, life }) => {
    const lang = ground.host.language.peek();
    const name = state(WORDS.defaultName[lang === "zh" ? 0 : 1]);
    const folder = state("");
    const selected = state<ReadonlySet<Key>>(new Set(allKeys));
    const problem = state<Words | null>(null);
    const done = state<{ readonly path: string; readonly left: readonly string[] } | null>(null);
    const titles = state<ReadonlyMap<Key, string>>(new Map());

    life.own(stay.live(tasks, {}, rows => {
      const map = new Map<Key, string>();
      for (const row of rows) map.set(row.key, row.title);
      titles.value = map;
    }));

    const chosenList = derived(() => allKeys.filter(k => selected.value.has(k)));

    const toggle = (key: Key, checked: boolean) => {
      const next = new Set(selected.peek());
      if (checked) next.add(key);
      else next.delete(key);
      selected.value = next;
    };

    const submit = async (from: From) => {
      problem.value = null;
      const trimmedFolder = folder.peek().trim();
      try {
        const res = await stay.call(createCanvas, {
          items: chosenList.peek(),
          name: name.peek(),
          ...(trimmedFolder ? { folder: trimmedFolder } : {}),
        }, { press: screen.pressed(from.event) as never });
        done.value = res.out;
      } catch (error) {
        if (error instanceof Refusal) problem.value = [error.says.zh, error.says.en];
        else problem.value = [createCanvas.refuses!["not-written"]!.zh, createCanvas.refuses!["not-written"]!.en];
      }
    };

    return () => {
      const finished = done.value;
      if (finished) {
        return [
          sentence(fill(WORDS.done, { path: finished.path }), {}),
          finished.left.length > 0 && sentence(finished.left.length === 1 ? WORDS.leftOutOne : fill(WORDS.leftOut, { n: finished.left.length }), {}, "side"),
          h(ActionRow, { label: WORDS.exportBtn }, [
            h(Button, {
              key: "open",
              label: WORDS.openCanvas,
              icon: "external-link",
              tone: "main",
              onPress: async () => {
                try {
                  const ensured = await stay.call(ensureFile, { path: finished.path });
                  await stay.call(openNote, { file: ensured.out.file });
                } catch (error) {
                  ground.host.report(error);
                }
                screen.close();
              },
            }),
            h(Button, { key: "close", label: WORDS.cancel, tone: "quiet", onPress: () => screen.close() }),
          ]),
        ];
      }

      const chosenCount = chosenList.value.length;
      const titleMap = titles.value;
      return [
        h(TextField, { label: WORDS.name, value: name, first: true, ...(problem.value ? { problem: problem.value } : {}) }),
        h(TextField, { label: WORDS.folder, value: folder, placeholder: WORDS.folderHint }),
        capped && sentence(WORDS.capped, {}, "side"),
        sentence(fill(WORDS.items, { chosen: chosenCount, total: allKeys.length }), {}, "side"),
        h(ActionRow, { label: WORDS.selectAll }, [
          h(Button, { key: "all", label: WORDS.selectAll, tone: "quiet", onPress: () => { selected.value = new Set(allKeys); } }),
          h(Button, { key: "clear", label: WORDS.clear, tone: "quiet", onPress: () => { selected.value = new Set(); } }),
        ]),
        ...allKeys.map(key => {
          const checked = state(selected.value.has(key));
          const label = titleMap.get(key) ?? key;
          return h(Checkbox, {
            key,
            label: asWritten(label),
            checked,
            onChange: next => toggle(key, next),
          });
        }),
        h(ActionRow, { label: WORDS.exportBtn }, [
          h(Button, {
            key: "export",
            label: WORDS.exportBtn,
            icon: "layout-dashboard",
            tone: "main",
            ...(chosenCount === 0 ? { blocked: WORDS.emptyChoice } : {}),
            onPress: submit,
          }),
          h(Button, { key: "cancel", label: WORDS.cancel, tone: "quiet", onPress: () => screen.close() }),
        ]),
      ];
    };
  });
};
