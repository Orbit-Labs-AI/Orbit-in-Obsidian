import { copyReport, diagnosticFields, type DiagnosticRow } from "../../contracts/system.ts";
import type { Name, Screen, Stay } from "../../kernel/index.ts";
import { Button, h, list, mount, PlainField, sentence, SettingSheet, state, type Words } from "../../ui/index.ts";
import type { DeviceLog } from "./log.ts";

const pair = ({ zh, en }: Name): Words => [zh, en];
const { step, level } = diagnosticFields.fields;
const recovered = { zh: "记录已恢复，可以正常查看了。", en: "Orbit can read the records again." };

function copy(screen: Screen, stay: Stay) {
  const copied = state(false);
  return () => h(Button, {
    label: copied.value ? ["已复制", "Copied"] : pair(copyReport.name),
    icon: copied.value ? "check" : "copy", tone: "main",
    onPress: async from => {
      await stay.call(copyReport, {}, { press: screen.pressed(from.event) });
      copied.value = true;
    },
  });
}

export function showProblems(screen: Screen, stay: Stay, log: DeviceLog) {
  mount(screen, stay, ({ life }) => {
    const count = state(0), report = copy(screen, stay);
    life.own(log.watch(() => { count.value = log.aside; }));
    return () => count.value ? h(SettingSheet, { act: report() },
      sentence([`Orbit 暂时读不了日志中的 ${count.value} 条记录。`, `Orbit set aside ${count.value} unreadable log ${count.value === 1 ? "entry" : "entries"}.`], {}),
      sentence(["你做过的修改还在，部分内容可能暂时看不到。记录恢复后，提示会自动消失。", "Your work is still there. Some changes may not appear until the records can be read again. This warning will then disappear."], {}),
      sentence(["反馈时可以附上诊断记录，里面没有笔记内容和个人信息。", "You can include diagnostics in a report. They contain no note text or personal details."], {}, "side"),
    ) : sentence(pair(recovered), {});
  });
}

function describe(row: DiagnosticRow, stay: Stay, id: number) {
  const what = row.step === "store.aside" && row.level === "resolved" ? recovered : step.options[row.step];
  const kind = level.options[row.level], amount = row.count ? ` (${row.count})` : "";
  const time = new Date(row.at).toISOString().slice(0, 19).replace("T", " ") + " UTC";
  const more = [time, stay.say(kind), row.ms === undefined ? "" : `${row.ms} ms`].filter(Boolean).join(" · ");
  return { id: String(id), name: stay.say(what) + amount, more, search: [row.step, row.level, ...pair(what), ...pair(kind), more].join(" ").toLowerCase() };
}

export function showLog(screen: Screen, stay: Stay, log: DeviceLog) {
  mount(screen, stay, ({ life }) => {
    const search = state(""), report = copy(screen, stay), entries = state<ReturnType<typeof describe>[]>([]);
    life.own(log.watch(() => { entries.value = log.recent().map((row, i) => describe(row, stay, i)); }));
    return () => {
      const query = search.value.trim().toLowerCase();
      return [
        h(PlainField, { label: ["搜索本机日志", "Search the device log"], icon: "search", kind: "words", first: true, clearable: true, value: search }),
        list({
          label: ["本机日志", "Device log"], place: "system.log", rows: entries.value.filter(item => item.search.includes(query)),
          id: item => item.id, name: item => item.name, more: item => item.more, facts: [],
          empty: query ? ["没有匹配的记录。", "No matching entries."] : ["这台设备还没有诊断记录。", "No diagnostics on this device yet."],
        }),
        entries.value.length > 0 && h(SettingSheet, { act: report() },
          sentence(["复制全部近期记录，不含笔记内容和个人信息。", "Copies all recent entries without note text or personal details."], {}, "side")),
      ];
    };
  });
}
