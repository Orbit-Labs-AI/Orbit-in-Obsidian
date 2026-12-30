import { copyReport, diagnosticFields, type DiagnosticRow } from "../../contracts/system.ts";
import type { Name, Screen, Stay } from "../../kernel/index.ts";
import { Button, h, list, mount, sentence, SettingSheet, state, type Life, type Words } from "../../ui/index.ts";
import { findBar } from "../../ui/parts/page/find.ts";
import type { DeviceLog } from "./log.ts";

const two = (n: number) => String(n).padStart(2, "0");
const pair = ({ zh, en }: Name): Words => [zh, en];
const { step, level } = diagnosticFields.fields;
const recovered = { zh: "记录已恢复，可以正常查看了。", en: "Orbit can read the records again." };

function copy(screen: Screen, stay: Stay, life: Life) {
  const copied = state(false);
  let clear: (() => void) | undefined;
  return () => h(Button, {
    label: copied.value ? ["已复制", "Copied"] : pair(copyReport.name),
    icon: copied.value ? "check" : "copy", tone: "main",
    onPress: async from => {
      await stay.call(copyReport, {}, { press: screen.pressed(from.event) });
      clear?.();
      copied.value = true;
      clear = life.after(1800, () => { copied.value = false; });
    },
  });
}

export function showProblems(screen: Screen, stay: Stay, log: DeviceLog) {
  mount(screen, stay, ({ life }) => {
    const warning = state({ count: log.aside, newer: log.newer }), report = copy(screen, stay, life);
    life.own(log.watch(() => { warning.value = { count: log.aside, newer: log.newer }; }));
    return () => {
      const { count, newer } = warning.value;
      const problem: Words = newer ? pair(step.options["store.newer"]) :
        [`Orbit 暂时读不了 ${count} 条记录。`, `Orbit can't read ${count} ${count === 1 ? "record" : "records"} yet.`];
      return h(SettingSheet, { act: report() },
        sentence(count ? problem : pair(recovered), {}),
        count > 0 && sentence(newer
          ? ["有些记录来自新版 Orbit。你做过的修改还在，更新后才能看到这些记录。", "Some records were written by a newer Orbit. Your work is still there. Update to see those records."]
          : ["你做过的修改还在，部分内容可能暂时看不到。记录恢复后，提示会自动消失。", "Your work is still there. Some changes may not appear until the records can be read again. This warning will then disappear."], {}),
        sentence(["反馈时可以附上诊断记录，里面没有笔记内容和个人信息。", "You can include diagnostics in a report. They contain no note text or personal details."], {}, "side"),
      );
    };
  });
}

function describe(row: DiagnosticRow, stay: Stay, id: number) {
  const what = row.step === "store.aside" && row.level === "resolved" ? recovered : step.options[row.step];
  const kind = level.options[row.level], amount = row.count ? ` (${row.count})` : "";
  const date = new Date(row.at);
  const time = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join("-") + " " +
    [date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join(":");
  const more = [time, stay.say(kind), row.ms === undefined ? "" : `${row.ms} ms`].filter(Boolean).join(" · ");
  return { id: String(id), name: stay.say(what) + amount, more, search: [row.step, row.level, ...pair(what), ...pair(kind), more].join(" ").toLowerCase() };
}

export function showLog(screen: Screen, stay: Stay, log: DeviceLog) {
  mount(screen, stay, ({ life, ground }) => {
    const search = state(""), report = copy(screen, stay, life), entries = state<ReturnType<typeof describe>[]>([]);
    const find = findBar({ label: ["搜索本机日志", "Search the device log"], value: search, life, ground });
    life.own(log.watch(() => { entries.value = log.recent().map((row, i) => describe(row, stay, i)); }));
    return () => {
      const query = search.value.trim().toLowerCase();
      return [
        entries.value.length > 0 && h(SettingSheet, { act: report() },
          sentence(["复制全部近期记录，不含笔记内容和个人信息。", "Copies all recent entries without note text or personal details."], {}, "side")),
        find.node(),
        list({
          label: ["本机日志", "Device log"], place: "system.log", rows: entries.value.filter(item => item.search.includes(query)),
          id: item => item.id, name: item => item.name, more: item => item.more, facts: [],
          empty: query ? ["没有匹配的记录。", "No matching entries."] : ["这台设备还没有诊断记录。", "No diagnostics on this device yet."],
        }),
      ];
    };
  });
}
