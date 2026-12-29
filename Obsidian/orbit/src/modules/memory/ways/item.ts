import type { ItemCode, ItemNow, PartCode, Row, Text } from "../../../contracts/detail.ts";
import { entries, getEntry, holdsOn, keysOf, restsOn, standings, subjectOf, type MemoryKey } from "../../../contracts/memory.ts";
import { projects } from "../../../contracts/project.ts";
import { filesChanged, type Context, type Key, type Of, type Stay } from "../../../kernel/index.ts";
import { localDay } from "../../../shared/day.ts";
import { asWritten, Button, h, mount, pair, screens, sentence, state } from "../../../ui/index.ts";
import type { Actions } from "../page/actions.ts";
import { visit } from "./remember.ts";

type Setup = (stay: Stay) => Actions;
const subjectName = (about: string, stay: Stay): string => {
  const one = subjectOf(about);
  if (one.key === "person:me") return stay.say({ zh: "我", en: "Me" });
  return one.key ? stay.nameOf(one.key) : one.name ?? one.in;
};

function related(after: boolean): PartCode {
  return {
    rows(item, stay, show) {
      return stay.live(entries, {}, rows => {
        const row = stay.get(entries, item as MemoryKey);
        if (!row) return show([]);
        const keys = new Set(keysOf(row));
        const linked = rows.filter(one => after ? restsOn(one).some(key => keys.has(key)) : keysOf(one).some(key => row.replaces.includes(key)));
        show(linked.map((one): Row => ({ key: one.key, title: one.text, to: one.key })));
      });
    },
  };
}

function sources(context: Context, setup: Setup): PartCode {
  return {
    says(item, stay, show) {
      return stay.live(entries, { where: row => row.key === item }, ([row]) => {
        const n = row?.sources.length ?? 0;
        show(n ? { zh: `${n} 个来源`, en: n === 1 ? "1 source" : `${n} sources` } : null);
      });
    },
    draw(screen, stay) {
      const { item } = screen.input as { item: MemoryKey };
      mount(screen, stay, surface => {
        const tick = state(0), actions = setup(stay);
        stay.on(filesChanged, () => { tick.value++; });
        const answer = surface.answer<Of<typeof getEntry.output>>(getEntry, () => { void tick.value; return { entry: item }; });
        return () => {
          const shown = answer.value.value;
          if (answer.error.value) return sentence(["暂时无法核对来源。", "Could not check sources."], {});
          if (!shown) return null;
          return [
            ...shown.sources.map(one => sentence(["{link}　{quote}　{state}", "{link}  {quote}  {state}"], {
              link: /^https?:/i.test(one.at) ? asWritten(one.at) : h(Button, {
                icon: "link", label: asWritten(one.title || one.at), onPress: () => visit(one.at, stay, context.use(screens)),
              }),
              quote: asWritten(one.words ?? ""), state: pair(standings[one.state]),
            }, "side")),
            shown.look && h(Button, { label: ["仍然成立", "Still true"], icon: "check", onPress: () => actions.still(shown) }),
          ];
        };
      });
    },
  };
}

export function entryItem(context: Context, setup: Setup): ItemCode {
  const now = (item: Key, stay: Stay, text?: Text): ItemNow => {
    const row = stay.get(entries, item as MemoryKey);
    if (!row) return { fate: stay.fate(entries, item as MemoryKey) === "on-its-way" ? "on-its-way" : "unknown" };
    const { key, about, since, until, always, lent, $ } = row, today = localDay(context.now());
    const shown = {
      item: { key, revision: $.revision, title: row.text }, path: [],
      values: { text: row.text, about, since, until, always, lent, details: row.details.length > 0, sources: row.sources, replaces: row.replaces },
      texts: text && text.revision === $.revision ? { details: text } : {},
      state: { mark: holdsOn(row, today) ? "done" as const : "waiting" as const, words: $.private ? { zh: "仅自己", en: "Only me" } : { zh: "已共享", en: "Shared" } },
      lines: [],
    };
    if ($.open.some(one => one.is === "unreadable")) return { ...shown, fate: "damaged" };
    return {
      ...shown, fate: "here", steps: [], open: $.open, mayNot: $.private ? [] : ["lent"],
      tools: setup(stay).tools(row, false).map(({ id, icon, label, onPress }) => ({
        id, icon, name: { zh: label[0], en: label[1] },
        run(event) {
          const ground = context.use(screens).here;
          if (event instanceof ground.win.value.Event && event.target instanceof ground.win.value.Element) return onPress({ at: event.target, ground, event, life: ground.view });
        },
      })),
    };
  };
  return {
    now,
    watch(item, stay, show) {
      let active = true, version = 0;
      const stop = stay.live(entries, { where: row => row.key === item }, ([row]) => {
        const turn = ++version;
        if (!row || !row.details.length) return show(now(item, stay, row && { text: "", revision: row.$.revision }));
        show(now(item, stay));
        void stay.text(entries, row.key, "details").then(found => {
          if (active && version === turn && found.revision === row.$.revision) show(now(item, stay, found));
        }, error => { if (active && version === turn) context.use(screens).host.report(error); });
      });
      return () => { active = false; stop(); };
    },
    choices(of, _item, stay) {
      if (of !== "about") return [];
      const known = new Set<string>(["person:me"]);
      for (const project of stay.all(projects)) known.add(project.key);
      for (const row of stay.all(entries)) for (const one of row.about) known.add(one);
      return [...known].map(value => ({ value, title: subjectName(value, stay) }));
    },
    nameOf: (of, value, stay) => of === "about" ? subjectName(String(value), stay) : String(value),
    parts: { sources: sources(context, setup), replaces: related(false), made: related(true) },
  };
}
