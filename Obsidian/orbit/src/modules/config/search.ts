import { switchModule } from "../../kernel/index.ts";
import type { Finding, ModuleState, PageId, SettingsPartItem, SettingsStay, SettingsTab } from "../../contracts/config.ts";
import { asWritten, Button, component, derived, h, insteadOn, mount, s, SettingCause, SettingFind, SettingFound, SettingIntro, SettingItemRow, state, UnfoldingAction, worksOn, type Child, type From, type Host, type Line, type State, type Words } from "../../ui/index.ts";
import { featureOf, finder, judge, levelOf, partLevelOf, type Answer, type Hit, type Verdict } from "./finder.ts";
import type { Reason, Trouble } from "./finds.ts";
import { readExplain, SettingRowView } from "./rows.ts";
import { lockWords, matchesWhen, targetScopeOf, toWords, writeSentence, type SettingEnv } from "./sentence.ts";

const words = {
  find: ["查找", "Find"],
  hint: ["搜索设置，或描述遇到的问题", "Search settings, or describe the problem"],
  none: ["没有匹配的设置。请换一个关键词，或描述遇到的问题。", "No matching settings. Try another word, or describe the problem."],
  former: ["以前的设置：{name}", "A former setting: {name}"],
  feature: ["功能", "Feature"],
  off: ["功能，已停用", "Feature, off"],
  why: ["{name}？找出原因", "{name}? Find the cause"],
  unchecked: ["没有找到原因。", "No cause was found."],
  done: ["设置已更新。", "Setting updated."],
  unknown: ["没有找到原因，已检查以下项目：", "No cause was found. Checked:"],
  mended: ["已修复。如果问题仍在，以下项目也已检查：", "Fixed. If the issue persists, these were also checked:"],
  looking: ["正在查找原因…", "Looking for the cause…"],
  failed: ["未能完成原因排查。", "Could not finish checking for the cause."],
  perhaps: ["其他匹配项", "Other matches"],
  view: ["查看", "View"],
} satisfies Record<string, Words>;
const filled = ([zh, en]: Words, [a, b]: Words): Words => [zh.replace("{name}", a), en.replace("{name}", b)];

/** What is typed outlives a drawing of the list, which Obsidian repeats after every change. */
export type Search = { readonly query: State<string>; focused: boolean; asked: string | null };
export const search = (): Search => ({ query: state(""), focused: false, asked: null });
type Around = {
  readonly stay: SettingsStay; readonly tab: SettingsTab; readonly now: Search; readonly mod: string; env(): SettingEnv;
  modules(): readonly ModuleState[]; parts?(): readonly SettingsPartItem[]; /** The pages that are there, each with the line below its name. */
  pages(): ReadonlyMap<string, string>; commands(): readonly Line[];
  /** Opens what stands behind the fold of a page. */
  unfold(page: string): void;
  pathOf?(id: string): readonly string[] | undefined;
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
  const { of, around } = ui.props.peek(), { stay, modules, tab } = around, verdict = state<Verdict | "failed" | null>(null), mended = state(false);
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
        if (advanced) around.unfold(page.id);
        return tab.open(around.pathOf?.(setting.id) ?? [page.id], setting.id);
      }
      const target = targetScopeOf(setting, stay.workspace);
      if (!target.writable || readExplain(stay, setting).locked) return look();
      await stay.update(setting.id, by.to, target.scope);
    } else if ("fix" in by && by.fix) await stay.invoke?.({ by: { id: by.fix.operation }, input: by.fix.input }, from);
    mended.value = true;
    look();
  };
  return ({ of }) => {
    const now = verdict.value, title = toWords(of.says);
    if (now === null || now === "failed") return h(SettingCause, { title, says: now ? words.failed : words.looking, fine: [] });
    const { cause, fine } = now, setting = cause && "setting" in cause.by ? settings.find(({ id }) => id === (cause.by as { setting: string }).setting) : undefined;
    const blocked = setting && (lockWords(readExplain(stay, setting)) ?? targetScopeOf(setting, stay.workspace).readOnlyReason);
    const result = mended.value ? (fine.length ? words.mended : words.done) : (fine.length ? words.unknown : words.unchecked);
    const says: Words = !cause ? result : blocked ? [`${cause.says.zh}${blocked[0]}。`, `${cause.says.en} ${blocked[1]}.`] : toWords(cause.says);
    return h(SettingCause, {
      title, says, fine: fine.map(toWords),
      act: cause && cause.fix.en ? h(Button, { label: toWords(cause.fix), tone: "main", blocked, onPress: from => mend(cause.by, from) }) : undefined,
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
  const ask = derived(() => finder({
    env: around.env(), modules: around.modules(), parts: around.parts?.() ?? [], pages: around.pages(), commands: around.commands().filter(({ id }) => id !== "config.open"),
  }));
  let shown = Boolean(now.query.peek().trim());
  ui.life.effect(() => {
    const query = now.query.value.trim(), typed = Boolean(query);
    if (now.asked !== null && now.asked !== query) asked.value = now.asked = null;
    if (typed === shown) return;
    shown = typed;
    ui.life.after(0, () => tab.settle());
  });
  const go = (page: PageId, advanced = false, row?: string) => () => { if (advanced) around.unfold(page); return tab.open((row && around.pathOf?.(row)) || [page], row); };
  const one = (hit: Exclude<Hit, { kind: "complaint" | "setting" }>): Child => {
    switch (hit.kind) {
      case "part": {
        const loc = partLevelOf(hit.of);
        if (!loc) return null;
        const [zh, en] = toWords(loc.page.name);
        const where: Words = loc.advanced ? [`${zh} › 高级设置`, `${en} › Advanced settings`] : [zh, en];
        const name = toWords(hit.of.data.name ?? { zh: hit.of.id, en: hit.of.id });
        const available = matchesWhen(hit.of.data.when, around.env());
        const on = hit.of.data.when?.device ?? "computer";
        return h(SettingFound, {
          key: "part:" + hit.of.id,
          where,
          ...(available ? { onOpen: go(loc.page.id, loc.advanced, `part:${hit.of.id}`) } : {}),
        }, h(SettingItemRow, {
          key: hit.of.id,
          ...(!available ? { icon: on === "computer" ? "monitor" : "smartphone" } : {}),
          name: available ? name : worksOn({ name, on }),
        }));
      }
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
      return h(SettingFound, { key, where: advanced ? [`${zh} › 高级设置`, `${en} › Advanced settings`] : [zh, en], onOpen: go(page.id, advanced, all[0]!.id) },
        ...all.map((of): Child => {
          if (matchesWhen(of.when, around.env())) return h(SettingRowView, { key: of.id, setting: of, stay, mod, feature: featureOf(around.modules(), of) });
          const on = of.when?.device ?? "computer", detail = insteadOn(of.feature, on);
          return h(SettingItemRow, { key: of.id, icon: on === "computer" ? "monitor" : "smartphone", name: worksOn({ name: toWords(of.name), on }), ...detail && { notes: [detail] } });
        }));
    });
  };
  const found = (typed: string): Child => {
    const { trouble, hits } = ask.value(typed);
    const leads = trouble && (trouble.leads || asked.value === typed);
    const others = hits.filter(hit => hit.kind !== "setting");
    return [
      leads && h(Cause, { key: "cause:" + trouble.of.id, of: trouble.of, around }),
      leads && hits.length > 0 && h(SettingIntro, { key: "perhaps", text: words.perhaps }),
      hits[0]?.kind === "setting" ? [settingsOf(hits), others.map(one)] : [others.map(one), settingsOf(hits)],
      trouble && !leads && h(UnfoldingAction, { key: "why", icon: "stethoscope", label: filled(words.why, toWords(trouble.of.says)), words: "shown", onPress: () => { asked.value = now.asked = typed; } }),
      !trouble && !hits.length && h(SettingIntro, { key: "none", text: words.none }),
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
