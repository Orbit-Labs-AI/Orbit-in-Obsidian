import { listMessages, messages, send, states, telemetryModule } from "../../contracts/telemetry.ts";
import type { ModuleState, Of, Screen, Stay, Words as Name } from "../../kernel/index.ts";
import { floors, type Message, type Use } from "../../shared/usage.ts";
import { Button, Disclosure, FailedState, LoadingState, PlainField, PropertyList, SettingIntro, SettingSheet, asWritten, fill, h, list, mount, state, type Property, type Words } from "../../ui/index.ts";
import { claimKeys } from "../../ui/layers.ts";

type Receipt = Of<typeof listMessages.output>[number];
const pair = ({ zh, en }: Name): Words => [zh, en];
const labels = telemetryModule.labels;
const title = pair(messages.name), back: Words = ["返回日期列表", "Back to days"];
const actor: Record<Use["who"], Words> = { person: ["本人", "You"], agent: ["智能体", "Agent"], itself: ["自动", "Orbit"] };
const systems = { mac: "macOS", windows: "Windows", linux: "Linux", android: "Android", ios: "iOS", other: "" };
const range = (value: number, steps: readonly number[]) => {
  const low = steps[value]!, high = steps[value + 1];
  return !high ? low + "+" : high === low + 1 ? String(low) : low + "–" + (high - 1);
};

function describe(body: string, parts: readonly ModuleState[]) {
  const message: Message = JSON.parse(body);
  const { app, carrier, system, workspace, notes, uses, errors } = message;
  const size = range(notes, floors.notes), os = systems[system];
  const sync = carrier === "git" ? "Git" : carrier === "obsidian-sync" ? "Obsidian Sync" : "";
  const facts: Words = [
    `在${os ? " " + os + " 上的" : ""} Obsidian ${app} 中，${workspace === "solo" ? "个人" : "团队"}空间有 ${size} 篇笔记，${sync ? "用 " + sync + " 同步" : "未启用同步"}。`,
    `Obsidian ${app}${os ? " on " + os : ""} used a ${workspace === "solo" ? "personal" : "team"} workspace with ${size} notes${sync ? ", synced by " + sync : " and no sync"}.`,
  ];
  const entries = new Map(parts.flatMap(({ of }) => [of, ...Object.values(of.operations ?? {})]).map(item => [item.id, item]));
  const rows: Property[] = uses.map(({ op, who, ms, bad }, index) => {
    const entry = entries.get(op);
    const name = entry?.name ?? { zh: "旧版操作", en: "Earlier operation" };
    const times = ms.flatMap((n, i) => n ? [range(n, floors.count) + " (" + range(i, floors.ms) + " ms)"] : []);
    const line = (language: keyof Name) => [...times, ...Object.entries(bad).map(([code, n]) => {
      const why = entry && "refuses" in entry && entry.refuses?.[code];
      return (why ? why[language] : language === "zh" ? "未完成" : "Not completed") + ": " + range(n, floors.count);
    })].join(", ");
    return { id: "use" + index, name: [actor[who][0] + "：" + name.zh, actor[who][1] + ": " + name.en], draw: [line("zh"), line("en")] };
  });
  errors.forEach(({ in: where, times }, i) => {
    const name = entries.get(where)?.name;
    rows.push({ id: "error" + i, name: ["出错：" + (name?.zh ?? "Orbit"), "Errors: " + (name?.en ?? "Orbit")], draw: range(times, floors.count) });
  });
  return { facts, rows };
}

const status = (row: Receipt): Words => {
  const { zh, en } = states[row.state];
  return row.body ? [zh, en] : [`${zh}：${row.calls} 次操作，${row.errors} 次出错`, `${en}. Calls: ${row.calls}, errors: ${row.errors}.`];
};

export function draw(screen: Screen, stay: Stay) {
  mount(screen, stay, surface => {
    const result = surface.answer<readonly Receipt[]>(listMessages, {}), enabled = surface.setting(send);
    const parts = surface.modules<ModuleState>();
    const current = state<Receipt | null>(null), bytes = state("");
    const open = (row: Receipt | null) => {
      bytes.value = row?.body ?? "";
      current.value = row;
      surface.title(row ? asWritten(row.day + " (" + row.version + ")") : title);
      surface.life.frame(() => screen.el.querySelector<HTMLElement>(row ? "button" : '[role="row"][tabindex="0"]')?.focus());
    };
    claimKeys(surface.ground, surface.life, event => {
      if (event.key !== "Escape" || !current.peek() || !screen.el.contains(event.target as Node)) return false;
      open(null);
      return true;
    });
    return () => {
      if (result.error.value) return h(FailedState, { cause: ["无法读取使用记录。", "Could not read the usage records."] });
      const rows = result.value.value;
      if (!rows) return h(LoadingState, { label: title });
      const selected = current.value;
      if (selected) {
        const { body } = selected;
        const message = body && describe(body, parts.value);
        return h(SettingSheet, { act: h(Button, { icon: "arrow-left", label: back, onPress: () => open(null) }) },
          h(SettingIntro, { text: status(selected) }),
          message ? [
            h(SettingIntro, { text: message.facts }),
            message.rows.length ? h(PropertyList, { label: ["调用次数、耗时和错误", "Calls, durations and errors"], properties: message.rows }) : null,
            h(Disclosure, { label: ["发送内容", "Message body"], place: messages.id, folds: [{
              id: "exact", says: [`查看原文（${body.length} 字节）`, `Exact message (${body.length} B)`],
              draw: () => h(PlainField, { label: ["发送内容", "Message body"], kind: "code", value: bytes, locked: ["只读，可复制。", "Read-only. You can copy this."] }),
            }] }),
          ] : selected.state === "counting" ? h(SettingIntro, { text: pair(labels.next) }) : null,
        );
      }
      const waiting = rows.filter(row => row.state === "waiting").length;
      const intro: Words = !enabled.value ? pair(labels.off)
        : waiting ? fill(pair(labels.waits), { n: waiting })
        : rows.some(row => row.body) ? pair(labels.kept) : pair(labels.empty);
      return [
        h(SettingIntro, { text: intro }),
        rows.length ? list({
          label: title, place: messages.id, rows, facts: [], empty: pair(labels.empty),
          id: row => String(rows.indexOf(row)), name: row => row.day + " (" + row.version + ")",
          more: status, onOpen: open,
        }) : null,
      ];
    };
  });
}
