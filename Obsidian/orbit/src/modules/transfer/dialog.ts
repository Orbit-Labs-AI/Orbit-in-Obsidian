import { Refusal } from "../../kernel/index.ts";
import type { LegacyEdition } from "../../contracts/transfer.ts";
import {
  ActionRow, AlertBar, asWritten, Button, counted, Disclosure, fill, h, openDialog, pair, PropertyList, sentence, state,
  type Fold, type Host, type Property, type Words,
} from "../../ui/index.ts";
import { translateHotkeys } from "./commands.ts";
import { Switch } from "./engine.ts";
import { edition, isLegacyPluginId } from "./plugins.ts";

export { Switch };

type Channels = { readonly team: boolean; readonly sync: boolean; readonly git: boolean; readonly policy: boolean };
const editions: Record<LegacyEdition, Words> = {
  team: ["团队版的 {count}", "{count} of the Team edition"], personal: ["个人版的 {count}", "{count} of the Personal edition"],
  mixed: ["团队版和个人版的 {count}", "{count} of both editions"], none: ["{count}", "{count}"],
};
const says = {
  asleep: {
    title: ["换到新版 Orbit", "Move to the new Orbit"], act: ["换过去", "Switch"], leave: ["以后再说", "Later"],
    now: ["旧插件照常工作，按下之前什么都不会变。", "Your old plugins work as before. Nothing changes until you press."],
    then: ["换过去时，旧插件会关闭，但仍保留安装，Obsidian 会重新加载一次。旧文件和快捷键都不动，随时可以换回来。", "When you switch, the old plugins are turned off but stay installed, and Obsidian reloads once. Old files and shortcuts stay as they are, and you can go back at any time."],
    settings: ["新版第一次运行时会读取旧设置和草稿，暂时用不上的留在原处。", "On its first start the new Orbit reads the old settings and drafts. What it cannot use yet stays where it is."],
  },
  awake: {
    title: ["换回旧版插件", "Go back to the old plugins"], act: ["换回去", "Go back"], leave: ["继续用新版", "Stay with the new one"],
    now: ["你正在用新版 Orbit。旧插件已关闭，仍保留安装。", "You are using the new Orbit. The old plugins are off and still installed."],
    then: ["换回去时，新版会关闭，旧插件重新打开，Obsidian 会重新加载一次。在新版里写的内容都留着，再换过来时还在。", "When you go back, the new Orbit is turned off and the old plugins on, and Obsidian reloads once. What you wrote in the new Orbit is kept for your return."],
    settings: ["旧设置和草稿还在原处，换回去就能接着用。", "The old settings and drafts are still in their place and work again when you go back."],
  },
} as const satisfies Record<string, Record<string, Words>>;
const words = {
  notYet: ["现在还不能换。{why}", "You cannot switch yet. {why}"], look: ["再看一次", "Look again"], checking: ["正在检查这台设备", "Checking this device"],
  unsynced: ["新版还没有接管同步，这里的改动暂时不会传到其他设备。", "The new Orbit does not sync yet, so changes made here do not reach your other devices for now."],
  unreadable: ["无法读取或保存设置。请检查磁盘空间和文件权限，然后再试一次。", "Settings could not be read or saved. Check disk space and file permissions, then try again."],
  retired: ["旧版 0.0.1 的内容不能带过来。", "The old version 0.0.1 cannot be brought over."],
  moved: ["插件列表刚刚变了，请重新加载 Obsidian。", "The list of plugins has just changed. Reload Obsidian."],
  details: ["换之前可以了解的", "Good to know before you switch"], shortcuts: ["{count}要重新设置", "{count} to set again"],
  switches: ["旧插件的开关在 Obsidian 设置的“第三方插件”里。", "The old plugins have their switches in Obsidian's settings, under Community plugins."],
  travels: ["其他设备会跟着换", "Your other devices switch too"],
  list: [
    "这台设备开关了哪些插件，会经 {ways} 传到其他设备，让那里也跟着切换。如果只想在这台设备上换，请不要把插件列表提交到团队仓库，并在 Obsidian Sync 里关闭“已启用的社区插件列表”。",
    "Which plugins are on here travels through {ways} and would switch your other devices too. To switch only this one, keep the list out of shared commits and turn off Active community plugin list in Obsidian Sync.",
  ],
} as const satisfies Record<string, Words>;

export function openSwitch(host: Host, gate: Switch, sleeping: boolean, back: () => Promise<void>, details: () => Promise<Channels>) {
  const { device } = gate, installed = gate.installed(), say = sleeping ? says.asleep : says.awake;
  const problem = state<Words | null>(null), checked = state(false), busy = state(false), unsynced = state(false), folds = state<readonly Fold[]>([]);
  const report = (error: unknown) => {
    if (!(error instanceof Refusal)) console.error(error);
    problem.value = error instanceof Refusal ? pair(error.says) : words.unreadable;
  };
  const shortcuts = async (): Promise<Fold | null> => {
    const { untranslatable, conflicts } = translateHotkeys((await gate.shortcuts()).map), rows: Property[] = [
      ...untranslatable.map(({ oldFullId, says }) => ({ id: oldFullId, name: asWritten(oldFullId), draw: pair(says) })),
      ...conflicts.map(({ targetId, message }, index) => ({ id: `conflict-${index}`, name: asWritten(targetId), draw: pair(message) })),
    ];
    return rows.length ? { id: "shortcuts", says: fill(words.shortcuts, { count: counted(rows.length, "个快捷键", "shortcut", "shortcuts") }), draw: () => h(PropertyList, { label: words.details, properties: rows }) } : null;
  };
  const look = async () => {
    problem.value = null;
    checked.value = false;
    try {
      const channels = await details(), ways = [channels.policy && "Orbit Sync", channels.git && "Git", channels.sync && "Obsidian Sync"].filter(way => way !== false);
      unsynced.value = !sleeping && !channels.sync && !device.support.carrierRunning?.();
      folds.value = [
        await shortcuts(),
        { id: "plugins", says: fill(editions[edition(installed, channels.team)], { count: counted(installed.length, "个旧插件", "old plugin", "old plugins") }), draw: () => [sentence(say.settings, {}, "side"), sentence(words.switches, {}, "side")] },
        ways.length > 0 && { id: "list", says: words.travels, draw: () => sentence(words.list, { ways: [ways.join("、"), ways.join(" and ")] }, "side") },
      ].filter(fold => fold !== null && fold !== false);
      if (!sleeping) return;
      if (await gate.unsupported()) problem.value = words.retired;
      else if (!device.live().some(isLegacyPluginId)) problem.value = words.moved;
      else gate.check(true);
    } catch (error) { report(error); } finally { checked.value = true; }
  };
  void look();
  const run = async () => {
    if (busy.peek()) return;
    busy.value = true;
    try { await (sleeping ? gate.take() : back()); } catch (error) { report(error); } finally { busy.value = false; }
  };
  const may = () => sleeping || installed.length > 0;
  openDialog(host.home, host.life, {
    key: "transfer.dialog", title: say.title, width: "medium", start: {},
    draw: form => [
      sentence(say.now, {}),
      sentence(say.then, {}),
      unsynced.value && h(AlertBar, { tone: "warn", text: words.unsynced }),
      problem.value && h(AlertBar, { tone: "warn", text: fill(words.notYet, { why: problem.value }), exits: [{ label: words.look, onPress: look }] }),
      folds.value.length > 0 && h(Disclosure, { label: words.details, place: "transfer.details", folds: folds.value }),
      h(ActionRow, { label: say.act, end: [
        h(Button, { key: "leave", label: say.leave, onPress: () => form.layer.close("done") }),
        may() && !problem.value && h(Button, { key: "act", label: say.act, tone: "main", blocked: sleeping && !checked.value ? words.checking : undefined, onPress: run }),
      ] }),
    ],
  });
}
