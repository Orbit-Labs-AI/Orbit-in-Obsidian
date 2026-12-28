import { switchModule } from "../../kernel/index.ts";
import type { Finding, ModuleState, PageId, SettingsStay, SettingsTab } from "../../contracts/config.ts";
import { asWritten, Button, component, h, mount, s, SettingCause, SettingFind, SettingFound, SettingIntro, SettingItemRow, state, UnfoldingAction, type Child, type From, type Host, type Line, type State, type Words } from "../../ui/index.ts";
import { featureOf, finder, judge, levelOf, type Answer, type Hit, type Verdict } from "./finder.ts";
import type { Reason, Trouble } from "./finds.ts";
import { SettingRowView } from "./rows.ts";
import { matchesWhen, targetScopeOf, toWords, writeSentence, type SettingEnv } from "./sentence.ts";

const words = {
  find: ["查找", "Find"],
  hint: ["找一项设置，或说说哪里不对", "Find a setting, or say what is wrong"],
  none: ["没有找到。换个说法，或者说说哪里不对。", "Nothing found. Try other words, or say what is wrong."],
  former: ["以前的设置：{name}", "A former setting: {name}"],
  computer: ["{name}：只能在电脑上设置", "{name}: only on a computer"],
  feature: ["功能", "Feature"],
  off: ["功能，已停用", "Feature, off"],
  why: ["{name}？找出原因", "{name}? Find the cause"],
  unknown: ["没有找到原因。这些都看过：", "No cause was found. This was looked at:"],
  mended: ["改好了。如果问题还在，这些也看过：", "Done. If it still happens, this was looked at too:"],
  looking: ["正在查找原因…", "Looking for the cause…"],
  failed: ["没能找完原因。", "The cause could not be looked for."],
  perhaps: ["也许在找", "Perhaps you look for"],
  view: ["查看", "Show it"],
} satisfies Record<string, Words>;
const filled = ([zh, en]: Words, [a, b]: Words): Words => [zh.replace("{name}", a), en.replace("{name}", b)];

/** What is typed outlives a drawing of the list, which Obsidian repeats after every change. */
export type Search = { readonly query: State<string>; focused: boolean; asked: string | null };
export const search = (): Search => ({ query: state(""), focused: false, asked: null });
type Around = {
  readonly stay: SettingsStay; readonly tab: SettingsTab; readonly now: Search; readonly mod: string; env(): SettingEnv;
  modules(): readonly ModuleState[]; /** The pages that are there, each with the line below its name. */
  pages(): ReadonlyMap<string, string>; commands(): readonly Line[];
};

const Cause = component({
  id: "config-cause",
  name: ["找出原因", "Find the cause"],
  purpose: ["按顺序看一个问题的原因，说出第一个成立的。", "Looks at the causes of a complaint in their order and says the first that holds."],
  props: { of: s.own<Trouble>(), around: s.own<Around>() },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { of, around: { stay, modules, tab } } = ui.props.peek(), verdict = state<Verdict | "failed" | null>(null), mended = state(false);
  const settings = modules().flatMap(({ settings = [] }) => settings), concerned = settings.filter(({ id }) => of.causes.some(cause => "setting" in cause && cause.setting === id));
  let turn = 0;
  const look = () => {
    const mine = turn += 1;
    void judge(of, modules(), stay).then(next => { if (mine === turn && !ui.life.ended) verdict.value = next; }, error => { if (mine === turn) verdict.value = "failed"; ui.host.report(error); });
  };
  look();
  if (concerned.length) ui.life.own(stay.settings(concerned, look));
  ui.life.own(stay.modules(look));
  const mend = async (by: Reason | Finding, from: From) => {
    if ("off" in by) await stay.invoke?.({ by: switchModule, input: { module: by.off, on: true, for: "device" } }, from);
    else if ("setting" in by) {
      const setting = settings.find(({ id }) => id === by.setting)!;
      if (by.to === null) {
        const { page, advanced } = levelOf(setting);
        return tab.open(advanced ? [page.id, `${page.id}.advanced`] : [page.id], setting.id);
      }
      await stay.update(setting.id, by.to, targetScopeOf(setting, stay.workspace).scope);
    } else if ("fix" in by && by.fix) await stay.invoke?.({ by: { id: by.fix.operation }, input: by.fix.input }, from);
    mended.value = true;
    look();
  };
  return ({ of }) => {
    const now = verdict.value, title = toWords(of.says);
    if (now === null || now === "failed") return h(SettingCause, { title, says: now ? words.failed : words.looking, fine: [] });
    const { cause, fine } = now, setting = cause && "setting" in cause.by ? settings.find(({ id }) => id === (cause.by as { setting: string }).setting) : undefined;
    const target = setting && targetScopeOf(setting, stay.workspace);
    return h(SettingCause, {
      title, says: cause ? toWords(cause.says) : mended.value ? words.mended : words.unknown, fine: fine.map(toWords),
      act: cause && cause.fix.en ? h(Button, { label: toWords(cause.fix), tone: "main", blocked: target && !target.writable ? target.readOnlyReason : undefined, onPress: from => mend(cause.by, from) }) : undefined,
    });
  };
});

const Results = component({
  id: "config-search",
  name: ["查找设置和问题", "Find settings and causes"],
  purpose: ["在设置首页查找设置、页面、功能、操作和以前的设置，或说出问题的原因。", "Finds settings, pages, features, actions and former settings above the list of pages, or names what is wrong."],
  props: { around: s.own<Around>() },
  words: {},
  role: "search",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { around } = ui.props.peek(), { now, stay, tab, mod } = around, asked = state(now.asked);
  let ask: ((words: string) => Answer) | null = null, asks: readonly ModuleState[] | null = null, shown = Boolean(now.query.peek().trim());
  ui.life.effect(() => {
    const typed = Boolean(now.query.value.trim());
    if (typed === shown) return;
    shown = typed;
    if (!typed) asked.value = now.asked = null;
    ui.life.after(0, () => tab.settle());
  });
  const go = (page: PageId, advanced = false, row?: string) => () => tab.open(advanced ? [page, `${page}.advanced`] : [page], row);
  const one = (hit: Exclude<Hit, { kind: "complaint" | "setting" }>): Child => {
    switch (hit.kind) {
      case "page": return h(SettingFound, { key: "page:" + hit.of.id, where: toWords(hit.of.name), onOpen: go(hit.of.id), note: asWritten(around.pages().get(hit.of.id) ?? "") });
      case "feature": return h(SettingFound, { key: "feature:" + hit.of.id, where: toWords(hit.of.name), onOpen: go("features"), note: hit.of.state === "off" ? words.off : words.feature });
      case "command": return h(UnfoldingAction, { key: "command:" + hit.of.id, icon: hit.of.icon ?? "chevron-right", label: hit.of.label, words: "shown", onPress: from => { tab.close(); return hit.of.onPress(from); } });
      case "moved": {
        const opens = around.commands().find(({ id }) => id === hit.of.opens);
        return h(SettingFound, { key: "moved:" + hit.of.id, note: filled(words.former, toWords(hit.of.name)) },
          h(SettingIntro, { text: [writeSentence(hit.of.now.zh, "", mod), writeSentence(hit.of.now.en, "", mod)] }), opens && one({ kind: "command", of: opens }));
      }
    }
  };
  const settingsOf = (hits: Answer["hits"]): Child => {
    const groups = new Map<string, Extract<Hit, { kind: "setting" }>["of"][]>();
    for (const hit of hits) if (hit.kind === "setting") { const { page, advanced } = levelOf(hit.of), key = `${page.id}${advanced ? ".advanced" : ""}`; groups.set(key, [...groups.get(key) ?? [], hit.of]); }
    return [...groups].map(([key, all]) => {
      const { page, advanced } = levelOf(all[0]!), [zh, en] = toWords(page.name);
      return h(SettingFound, { key, where: advanced ? [`${zh} › 高级`, `${en} › Advanced`] : [zh, en], onOpen: go(page.id, advanced, all[0]!.id) },
        ...all.map((of): Child => matchesWhen(of.when, around.env()) ? h(SettingRowView, { key: of.id, setting: of, stay, mod, feature: featureOf(around.modules(), of) }) : h(SettingItemRow, { key: of.id, name: filled(words.computer, toWords(of.name)) })));
    });
  };
  const found = (typed: string): Child => {
    const modules = around.modules();
    if (!ask || asks !== modules) {
      asks = modules;
      ask = finder({ env: around.env(), modules, pages: around.pages(), commands: around.commands().filter(({ id }) => id !== "config.open") });
    }
    const { trouble, hits } = ask(typed);
    const leads = trouble && (trouble.leads || asked.value === trouble.of.id), causes = leads ? trouble.of.causes.flatMap(cause => "setting" in cause ? [cause.setting] : []) : [];
    const near = hits.filter(hit => hit.kind !== "setting" || !causes.includes(hit.of.id)), others = near.filter(hit => hit.kind !== "setting");
    return [
      leads && h(Cause, { key: "cause:" + trouble.of.id, of: trouble.of, around }),
      leads && near.length > 0 && h(SettingIntro, { key: "perhaps", text: words.perhaps }),
      near[0]?.kind === "setting" ? [settingsOf(near), others.map(one)] : [others.map(one), settingsOf(near)],
      trouble && !leads && h(UnfoldingAction, { key: "why", icon: "stethoscope", label: filled(words.why, toWords(trouble.of.says)), words: "shown", onPress: () => { asked.value = now.asked = trouble.of.id; } }),
      !trouble && !near.length && h(SettingIntro, { key: "none", text: words.none }),
    ];
  };
  return () => {
    const typed = now.query.value.trim();
    return h(SettingFind, { value: now.query, label: words.find, placeholder: words.hint }, typed ? found(typed) : null);
  };
});

export const drawSearch = (host: Host, around: Around) => (into: unknown) => {
  const place = into as HTMLElement, { now } = around, mounted = mount(host, place, () => h(Results, { around }));
  const follow = () => { now.focused = place.querySelector("input") === place.ownerDocument.activeElement; };
  mounted.life.seen(place, seen => {
    const field = place.querySelector("input");
    if (!seen || !now.focused || !field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  });
  mounted.life.on(place, "focusin", follow);
  mounted.life.on(place, "focusout", event => { if (event.relatedTarget) now.focused = false; });
  return () => { mounted.end(); };
};
