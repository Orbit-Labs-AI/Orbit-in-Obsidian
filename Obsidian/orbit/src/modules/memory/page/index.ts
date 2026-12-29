import { openNew as chat } from "../../../contracts/alphaino.ts";
import { amongOf, openItem, openNew } from "../../../contracts/detail.ts";
import {
  createEntry, entries, listEntries, listSubjects, memoryLimits, memoryPage, openMemory, subjectOf,
  type EntryShown,
} from "../../../contracts/memory.ts";
import { digest, filesChanged, Refusal, type Context, type Draw, type Of, type Stay } from "../../../kernel/index.ts";
import {
  AlertBar, asWritten, Button, derived, EmptyState, fill, FilterChip, FootLine, formatMonthTitle, h, list, LoadingState, mount,
  openDialog, Page, pair, Picker, screens, state, StateMark, TextField, together, type From, type Line, type Words,
} from "../../../ui/index.ts";
import type { Actions } from "./actions.ts";
import { recentlyRemembered, sumUp, timeline } from "./presentation.ts";

type Query = Of<typeof listEntries.input>;
type Results = Of<typeof listEntries.output>;
type Subjects = Of<typeof listSubjects.output>;
type LineOfTime = ReturnType<typeof timeline>[number];
const aboutLabel: Words = ["归类", "Subject"];
const writeLabel: Words = ["记一条", "Add memory"];
const clearLabel: Words = ["清除筛选", "Clear filters"];
const allLabel: Words = ["全部", "All"];
const viewLabel: Words = ["查看记忆", "View memories"];
const agentLabel: Words = ["Agent 记下的", "From agents"];
const changing = (row: EntryShown) => ({ entry: row.entry, revision: row.revision });

export function memoryView(context: Context, setup: (stay: Stay) => Actions): Draw {
  return (screen, stay) => {
    mountPage(screen, stay, context, setup(stay));
  };
}


function mountPage(screen: Parameters<Draw>[0], stay: Stay, context: Context, actions: Actions) {
  mount(screen, stay, surface => {
    const { life, ground } = surface, ui = context.use(screens), team = stay.workspace.kind === "team";
    const asked = (screen.input ?? {}) as Of<typeof openMemory.input>, name = pair(memoryPage.name);
    surface.title(name);
    const kept = (screen.look ?? {}) as { readonly search?: unknown; readonly view?: unknown; readonly about?: unknown; readonly scope?: unknown; readonly ended?: unknown; readonly look?: unknown; readonly agents?: unknown };
    const about = state(asked.about ?? (typeof kept.about === "string" ? kept.about : "")), search = state(typeof kept.search === "string" ? kept.search : "");
    const view = state<string>(asked.about !== undefined ? (about.peek().startsWith("time") ? "time" : "current") : kept.view === "time" || kept.view === "future" ? kept.view : "current");
    const ended = state(asked.only === undefined ? kept.ended === true : asked.only === "ended"), look = state(asked.only === undefined ? kept.look === true : asked.only === "look"), agents = state(asked.only === undefined ? kept.agents === true : asked.only === "agents");
    const scope = state<Query["scope"]>(kept.scope === "mine" || kept.scope === "shared" ? kept.scope : undefined), chosen = state<ReadonlySet<string>>(new Set());
    life.effect(() => { screen.keep?.({ search: search.value, view: view.value, about: about.value, scope: scope.value ?? null, ended: ended.value, look: look.value, agents: agents.value }); });
    const pages = state<readonly string[]>([]), tick = state(0), error = state<Words | null>(null);
    const seenKey = `memory.seen:${digest(stay.me)}`, last = ui.host.keep.read(seenKey);
    const watermark = state(typeof last === "string" ? last : "");
    const recent = surface.watch(show => stay.live(entries, { where: row => recentlyRemembered(row, stay.me) }, rows => show(rows.map(row => row.$.made.at ?? ""))), [] as readonly string[]);
    const unseen = derived(() => recent.value.filter(at => at > watermark.value));
    life.effect(() => {
      if (!agents.value) return;
      const newer = unseen.peek();
      if (!newer.length) return;
      const newest = newer.reduce((a, b) => a > b ? a : b);
      if (ui.host.keep.write(seenKey, newest)) watermark.value = newest;
    });
    const turn = (work: () => void) => together(() => { pages.value = []; chosen.value = new Set(); work(); });
    const clear = () => turn(() => {
      about.value = ""; view.value = "current"; search.value = ""; ended.value = false; look.value = false; agents.value = false; scope.value = undefined;
    });
    const filters = [ended, look, agents];
    for (const active of filters) life.effect(() => {
      if (active.value) for (const other of filters) if (other !== active) other.value = false;
    });
    life.effect(() => {
      void view.value; void search.value; void scope.value; void about.value; void look.value; void agents.value; void ended.value;
      chosen.value = new Set(); pages.value = [];
    });
    stay.on(filesChanged, () => { tick.value++; });
    const subjects = surface.answer<Subjects>(listSubjects, () => { void tick.value; return {}; });
    const query = (): Query => {
      void tick.value;
      const after = pages.value.at(-1), text = search.value.trim();
      return {
        only: view.value === "future" ? "coming" : look.value ? "look" : ended.value ? "ended" : agents.value ? "agents" : view.value === "time" ? "all" : "holds",
        ...scope.value && { scope: scope.value }, ...about.value && { about: about.value }, ...text && { search: text },
        limit: memoryLimits.page, ...after && { after },
      };
    };
    const found = surface.answer<Results>(listEntries, query);
    const options = () => subjects.value.value?.subjects ?? [];
    const selectedName = () => options().find(one => one.about === about.value)?.name ?? about.value;
    const choose = (id: string) => turn(() => { about.value = id; view.value = id === "time" || id.startsWith("time/") ? "time" : "current"; });
    const subjectsMenu = ({ ground, life }: From) => {
      openDialog(ground, life, {
        key: "memory.subject", title: aboutLabel, start: { value: about.value, own: "" },
        draw: ({ fields, layer }) => [
          h(Picker, {
            label: ["人员、项目、时间和自定义维度", "People, projects, time and custom dimensions"], searchable: true, first: true, value: fields.value,
            options: () => [{ id: "", label: allLabel }, ...options().map(one => ({
              id: one.about, label: asWritten(one.name), note: asWritten(String(one.holds + one.ended + one.coming)), keywords: [one.about],
              group: asWritten(options().find(group => group.about === one.in)?.name ?? one.in),
            }))],
            onPick: option => { choose(option.id); layer.close("done"); },
          }),
          h(TextField, { label: ["新归类", "New subject"], placeholder: ["如 供应商/北方印刷", "For example, Suppliers/North Press"], value: fields.own }),
          h(Button, { label: ["使用这个归类", "Use this subject"], onPress: () => { if (fields.own.value.trim()) { choose(fields.own.value.trim()); layer.close("done"); } } }),
        ],
      });
    };
    const write = () => {
      const subject = about.peek();
      const known = subject && !["people", "projects", "time"].includes(subject) ? [subject] : [];
      return stay.call(openNew, { by: createEntry.id, ...known.length && { with: { about: known } } });
    };
    const answer = () => found.ready.value && !found.error.value ? found.value.value : undefined;
    const rows = () => answer()?.entries ?? [];
    const selected = () => rows().filter(row => chosen.value.has(row.entry)).map(changing);
    const open = (row: EntryShown) => stay.call(openItem, { item: row.entry, among: amongOf(rows().map(one => one.entry), row.entry) });
    const rowActions = (one: EntryShown) => {
      const row = stay.get(entries, one.entry);
      if (row?.$.revision !== one.revision) return [];
      return [
        { id: "memory.correct", icon: "pencil", label: ["更正", "Correct"] as Words, onPress: () => open(one) },
        ...one.sources.length ? [{ id: "memory.sources", icon: "link", label: ["来源", "Sources"] as Words, onPress: () => actions.open(one.entry, "sources") }] : [],
        ...actions.tools(row, one.look),
      ];
    };
    const summarize = () => {
      const keys = selected().map(one => one.entry);
      const focus = selectedName() || search.value || stay.say(memoryPage.name);
      return stay.call(chat, sumUp(focus, keys.length ? keys : rows().map(row => row.entry), ground.host.language.value));
    };
    const showProblem = (failure: unknown) => {
      if (failure instanceof Refusal) error.value = pair(failure.says);
      else ground.host.report(failure, ground);
    };
    life.on(screen.el, "keydown", event => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, [contenteditable="true"], button, [role="textbox"]')) return;
      const key = event.key.toLowerCase(), id = target.closest<HTMLElement>("[data-id]")?.dataset.id;
      const row = rows().find(one => one.entry === id || id?.startsWith(one.entry + "/"));
      const picked = selected(), which = picked.length ? picked : row ? [changing(row)] : [];
      const from: From = { event, at: target, ground, life };
      const run = async () => {
        if (key === "n") return write();
        if (key === "m" && picked.length > 1) return actions.merge(picked);
        if (key === "delete" && which.length) return actions.forget(which, from);
        if (key === "e" && row) return actions.replace(row);
        if (key === "s" && row?.look) return actions.still(row);
      };
      if (key === "n" || key === "m" && picked.length > 1 || key === "delete" && which.length || row && (key === "e" || key === "s")) {
        event.preventDefault();
        void run().catch(showProblem);
      }
    });
    const lines = (): Line[] => {
      const selectedRows = selected(), subject = about.value;
      const items: Line[] = [
        { id: "memory.subject", label: aboutLabel, icon: "filter", onPress: subjectsMenu },
        { id: "memory.agents", label: agentLabel, count: unseen.value.length, checked: agents.value, onPress: () => { agents.value = !agents.value; } },
        { id: "memory.ahead", label: ["尚未开始", "Coming up"], checked: view.value === "future", onPress: () => { clear(); view.value = "future"; } },
      ];
      if (team) for (const id of ["mine", "shared"] as const) items.push({
        id: `memory.${id}`, label: id === "mine" ? ["仅自己", "Only mine"] : ["已共享", "Shared"], checked: scope.value === id,
        onPress: () => { scope.value = scope.value === id ? undefined : id; },
      });
      if (subject && !subjectOf(subject).key && !["people", "projects", "time"].includes(subject)) items.push({
        id: "memory.rename", label: ["重命名归类", "Rename subject"], icon: "pencil", onPress: () => actions.rename(subject, choose),
      });
      if (selectedRows.length > 1) items.push({ id: "memory.merge", label: ["合并所选", "Merge selected"], icon: "combine", keys: "M", onPress: () => actions.merge(selectedRows) });
      if (selectedRows.length) items.push({ id: "memory.forget", section: "danger", label: ["忘掉所选", "Forget selected"], keys: "Delete", onPress: from => actions.forget(selectedRows, from) });
      items.push({ id: "memory.clear", label: clearLabel, onPress: clear });
      return items;
    };
    const privacy = (row: EntryShown) => team && !row.shared && h(StateMark, {
      state: "locked", words: "hidden", label: ["仅自己：只保存在这台设备，不同步给团队", "Only me: stored on this device, not synced to the team"],
    });
    const body = (result: Results) => {
      const narrowed = !!(about.value || scope.value || search.value.trim() || agents.value || look.value || ended.value || pages.value.length);
      const empty = narrowed ? h(EmptyState, { kind: "filtered", reason: ["没有符合条件的记忆。", "No matching memories."], primary: { label: clearLabel, onPress: clear } })
        : h(EmptyState, { icon: "brain", reason: ["写下一句以后还会用到的话。", "Write down something worth remembering."], primary: { label: writeLabel, onPress: write } });
      const who = (one: EntryShown) => one.about.map(subject => subject.name).join(", ");
      if (view.value === "time") {
        const dates = timeline(result.entries), months = [...new Set(dates.map(one => one.month))];
        return list<LineOfTime>({
          place: "memory.time", label: viewLabel, rows: dates, empty, group: one => one.month,
          groups: months.map(id => ({ id, name: [formatMonthTitle(`${id}-01`, "zh"), formatMonthTitle(`${id}-01`, "en")] })),
          id: one => `${one.row.entry}/${one.ended ? "end" : "start"}`, name: one => one.row.text, sign: one => privacy(one.row),
          facts: [
            { id: "about", name: aboutLabel, width: 144, draw: one => who(one.row) },
            { id: "day", name: ["日期", "Day"], width: 160, end: true, draw: one => fill(one.ended ? ["结束于 {day}", "Ended {day}"] : ["开始于 {day}", "Began {day}"], { day: one.day }) },
          ],
          actions: one => rowActions(one.row), onOpen: one => open(one.row),
        });
      }
      return list<EntryShown>({
        place: "memory.list", label: viewLabel, rows: result.entries, empty, chosen, id: one => one.entry, name: one => one.text, sign: privacy,
        title: one => one.look ? fill(["{text}（待核对）", "{text} (needs a look)"], { text: one.text }) : one.text,
        facts: [
          { id: "about", name: aboutLabel, width: 152, draw: who },
          { id: "day", name: ended.value ? ["截至", "Until"] : ["起始", "Since"], width: 112, end: true, draw: one => (ended.value ? one.until : one.since) ?? "" },
        ],
        actions: rowActions, onOpen: open,
      });
    };
    return () => {
      const result = answer(), count = subjects.value.value, selectedRows = selected();
      const newer = unseen.value, problem = found.error.value || subjects.error.value;
      const cause: Words | null = error.value ?? (problem instanceof Refusal ? pair(problem.says) : problem ? ["读取记忆失败。", "Could not read memories."] : null);
      return h(Page, {
        title: name, find: { label: ["搜索记忆", "Search memories"], value: search },
        views: { label: viewLabel, value: view, options: [
          { id: "current", label: ["当前", "Current"] }, { id: "time", label: ["时间", "Timeline"] }, ...(count?.coming || view.value === "future" ? [{ id: "future", label: ["将来", "Upcoming"] as Words }] : []),
        ] },
        counts: [
          !!about.value && h(FilterChip, { label: asWritten(selectedName()), onRemove: () => choose("") }),
          scope.value && h(FilterChip, { label: scope.value === "mine" ? ["仅自己", "Only mine"] : ["已共享", "Shared"], onRemove: () => { scope.value = undefined; } }),
          (agents.value || !!newer.length) && h(FilterChip, {
            label: agents.value ? agentLabel : ["Agent 新记", "New from agents"], on: agents,
            ...!agents.value && { count: newer.length },
          }),
          h(FilterChip, { label: ["待核对", "Needs a look"], count: count?.look ?? 0, on: look }),
          h(FilterChip, { label: ["已结束", "Ended"], count: count?.ended ?? 0, on: ended }),
        ],
        tools: [
          { id: "memory.choose", label: aboutLabel, icon: "filter", onPress: subjectsMenu },
          ...rows().length && stay.may(chat).yes ? [{ id: "memory.sum", label: ["总结", "Sum up"] as Words, icon: "sparkles", onPress: summarize }] : [],
          ...selectedRows.length > 1 ? [{ id: "memory.merge-selected", label: ["合并", "Merge"] as Words, icon: "combine", count: selectedRows.length, onPress: () => actions.merge(selectedRows) }] : [],
        ],
        act: { label: writeLabel, icon: "plus", onPress: write }, more: lines,
        news: cause && h(AlertBar, { tone: "crit", text: cause, exits: [{ label: ["重试", "Try again"], onPress: () => { error.value = null; tick.value++; } }] }),
        foot: h(FootLine, {}, [
          pages.value.length > 0 && h(Button, { label: ["上一页", "Previous"], onPress: () => { pages.value = pages.value.slice(0, -1); chosen.value = new Set(); } }),
          !!result?.more && h(Button, { label: ["下一页", "Next"], onPress: () => { pages.value = [...pages.value, result.more!]; chosen.value = new Set(); } }),
        ]),
      }, result ? body(result) : !cause && h(LoadingState, { shape: "rows", count: 8 }));
    };
  });
}
