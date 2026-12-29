import { conclude, decisionFields, decisionLimits, decisionRefusals, decisions, sides, standing, updateDecision, wordingOf, type Decision, type DecisionKey, type Point } from "../../contracts/decision.ts";
import { sends } from "../../contracts/detail.ts";
import { fields } from "../../contracts/editor.ts";
import { digest, undo, type ActId, type Context, type Day, type Draw, type Of } from "../../kernel/index.ts";
import { ActionRow, AlertBar, asWritten, Button, DateField, h, mount, Native, PlainField, Segmented, sentence, state, toast, UnfoldingAction, type From, type Keep, type Life, type Option, type State, type Words } from "../../ui/index.ts";
import { pair, why } from "./list.ts";
import { teamOptions } from "./team.ts";

const own: Words = ["写下别的决定", "Something else"], add: Words = ["添加选项", "Add option"];
const edit: Words = ["编辑选项和优缺点", "Edit options and points"];
const remove: Words = ["移除", "Remove"], other = "other";
type Changes = Omit<Of<typeof updateDecision.input>, "decision">;

export const options = (context: Context): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { item } = screen.input as { item: DecisionKey }, { ground, life } = surface;
    const send = sends(stay, screen.pressed), choose = state(""), editing = state(false), adding = state(false), ownWords = state("");
    const prefix = digest(JSON.stringify([stay.me, stay.workspace.name, item]));
    const keep = (id: string): Keep => ({
      read: key => ground.host.keep.read(`${prefix}:${id}:${key}`),
      write: (key, value) => ground.host.keep.write(`${prefix}:${id}:${key}`, value),
    });
    const entries = new Map<string, State<string>>(), error = state<Words | null>(null);
    const nearby = surface.live<Decision>(decisions, { where: (row: Decision) => row.key === item || row.replaces.includes(item) });
    const current = () => nearby.value.find(one => one.key === item);
    const team = stay.workspace.kind === "team" ? teamOptions(context, stay, send, keep, error, life, current) : null;
    const again = state(""), changed = state(false);
    let shown = "", savedDay: string | null | undefined;
    life.effect(() => {
      const row = current(), wording = row && wordingOf(row);
      if (wording !== shown || row && standing(row)) {
        changed.value = !!choose.peek() && !!row && !standing(row);
        choose.value = "";
        shown = wording ?? "";
      }
      if (row && (savedDay !== row.again || standing(row))) {
        savedDay = row.again;
        again.value = savedDay ?? "";
      }
      for (const one of [...row?.options ?? [], ...row?.points ?? []]) {
        const value = entries.get(one.id);
        if (value) value.value = one.words; else entries.set(one.id, state(one.words));
      }
    });
    life.on(screen.el, "keydown", event => {
      if (event.key === "Escape" && choose.peek() && !event.isComposing) { event.preventDefault(); event.stopPropagation(); choose.value = ""; }
    });
    return () => {
      const row = current();
      if (!row || row.$.open.some(one => one.is === "unreadable" || one.is === "incomplete")) return null;
      const outcome = standing(row), revision = row.$.revision, wording = wordingOf(row);
      const frozen = row.archived || nearby.value.some(one => one.key !== item) || row.$.open.some(one => one.is === "other-value");
      const done = (act: ActId, text: Words) => toast(ground, { key: `${item}:done`, text, action: { label: ["撤销", "Undo"], onPress: async ({ event }) => {
        const result = await send({ by: undo, input: { act } }, event);
        if (result.out.kept.length) toast(ground, { text: ["有些改动无法撤销。", "Some changes could not be undone."] });
      } } });
      const update = async (change: Changes, event?: Event) => {
        try {
          const { act } = await send({ by: updateDecision, input: { decision: item, ...change }, expect: [revision] }, event);
          error.value = null;
          if (act && event) done(act, ["已移除", "Removed"]);
        } catch (failure) { error.value = why(failure); throw failure; }
      };
      const input = (id: string, label: Words, change: (words: string) => Changes, drop?: Changes) => {
        if (!entries.has(id)) entries.set(id, state(""));
        return h(PlainField, {
          key: id, label, first: id === "new", kind: "words", value: entries.get(id)!, keep: keep(id), clears: !drop,
          validate: (words: string) => !words.trim() && drop ? ["请写下内容", "Enter some text"] : undefined,
          onCommit: async (words: string) => { if (words.trim()) await update(change(words)); },
        });
      };
      const change = (id: string, label: Words, point = false) => {
        const field = point ? "points" : "options", drop = { [field]: { remove: [id] } };
        return h(ActionRow, { key: id, label, end: h(UnfoldingAction, { label: remove, icon: "minus", onPress: ({ event }: From) => update(drop, event) }) },
          input(id, label, words => ({ [field]: { words: [{ id, words }] } }), drop));
      };
      const notes = (id: string) => (["for", "against"] as const).flatMap(side => {
        const words = row.points.filter(p => p.option === id && p.side === side).map(p => p.words);
        return words.length ? [stay.say(sides[side]) + ": " + words.join(stay.say({ zh: "；", en: "; " }))] : [];
      });
      const pointFields = (id: string, side: Point["side"]) => [
        ...row.points.filter(p => p.option === id && p.side === side).map(p => change(p.id, pair(sides[side]), true)),
        input(id + side, side === "for" ? ["添加优点", "Add a point for"] : ["添加缺点", "Add a point against"], words => ({ points: { add: [{ option: id, side, words }] } })),
      ];
      const voting = team?.(row, frozen, notes);
      const blocked = frozen || (voting ? !voting.deciding : !!outcome);
      const choice = choose.value, chosen = row.options.find(one => one.id === choice);
      const deciding = !blocked && !!choice && (choice === other || !!chosen);
      return [
        error.value && h(AlertBar, { text: error.value, tone: "crit", onDismiss: () => { error.value = null; } }),
        changed.value && !blocked && h(AlertBar, { text: pair(decisionRefusals.reworded), onDismiss: () => { changed.value = false; } }),
        voting?.team,
        voting && !voting.draft && !voting.deciding ? null : blocked ? row.options.map(one => [
          sentence(["{name}", "{name}"], { name: asWritten((outcome?.options.includes(one.id) ? "✓ " : "") + one.words) }),
          ...notes(one.id).map(note => sentence(["{note}", "{note}"], { note: asWritten(note) }, "side")),
        ]) :
          h(Segmented, { value: choose, onPick: () => { changed.value = adding.value = editing.value = false; }, along: "column", label: pair(decisionFields.options), options: [
            ...row.options.filter(one => !voting?.tied || voting.tied.includes(one.id)).map(one => ({ id: one.id, label: asWritten(one.words), note: asWritten(notes(one.id).join(" · ")) })),
            ...!voting?.tied ? [{ id: other, label: own }] : voting.tied.includes(other) ? [{ id: other, label: asWritten(voting.other) }] : [],
          ] as Option[] }),
        deciding && choice === other && !voting?.tied && h(PlainField, { kind: "words", value: ownWords, label: own, keep: keep("own") }),
        deciding && !row.again && h(DateField, { label: pair(decisionFields.again), value: again }),
        deciding && sentence(pair(decisionFields.reason), {}, "side"),
        deciding && h(Native, { key: JSON.stringify([choice, revision]), mount: (element: HTMLElement, active: Life) => {
          let event: Event | undefined;
          active.on(element, "click", e => { event = (e.target as Element).closest("button") ? e : undefined; }, { capture: true });
          active.on(element, "keydown", e => { event = (e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.isComposing ? e : undefined; }, { capture: true });
          const label = stay.say(decisionFields.reason), decide = stay.say(conclude.name);
          const begin = (base?: { text: string; revision: string }) => {
            if (active.ended) return;
            context.use(fields)(active).composer(element, {
              label, hint: label, shape: "short", draft: ["decision", prefix], ...base && { base }, sendLabel: decide, sendEmpty: decide, onCancel: () => { choose.value = ""; },
              send: async reason => {
                const press = event;
                event = undefined;
                const words = voting?.tied ? voting.other : ownWords.peek().trim();
                if (choice === other && (!words || words.length > decisionLimits.option)) return { failed: stay.say({ zh: "请用 1 到 200 个字写下决定。", en: "Write your choice in 1 to 200 characters." }) };
                try {
                  const { act } = await send({ by: conclude, input: { decision: item, wording, ...voting && { review: revision }, ...chosen ? { outcome: [chosen.id] } : { words }, reason, ...!row.again && again.peek() && { again: again.peek() as Day } }, expect: [revision] }, press);
                  if (act && (!voting || voting.tied)) done(act, ["已决定", "Decided"]);
                  else if (act) toast(ground, { key: `${item}:done`, text: ["已决定", "Decided"] });
                  choose.value = ownWords.value = "";
                  return { done: true };
                } catch (failure) { return { failed: why(failure)[ground.host.language.peek() === "zh" ? 0 : 1] }; }
              },
            });
            active.frame(() => element.scrollIntoView({ block: "nearest" }));
          };
          if (!row.reason.length) begin();
          else void stay.text(decisions, item, "reason").then(begin, failure => { if (!active.ended) error.value = why(failure); });
        } }),
        !row.archived && (!voting || voting.owner && voting.draft) && [
          h(ActionRow, { label: pair(decisionFields.options) },
            (!!row.options.length || !voting && blocked || deciding) && h(Button, { label: add, icon: "plus", onPress: () => { choose.value = ""; adding.value = !adding.value; } }),
            !!row.options.length && h(Button, { label: edit, icon: "pencil", onPress: () => { choose.value = ""; editing.value = !editing.value; } })),
          !deciding && (adding.value || !row.options.length && (!blocked || voting?.draft)) && input("new", ["新选项，按回车添加", "New option, Enter to add"], words => ({ options: { add: [{ words }] } })),
          !row.options.length && (!blocked || voting?.draft) && !deciding && h(Native, { key: "begin", mount: (_: HTMLElement, active: Life) => {
            active.frame(() => screen.el.querySelector<HTMLElement>("input[data-first]")?.focus());
          } }),
          editing.value && row.options.map(one => [
            change(one.id, pair(decisionFields.options)), pointFields(one.id, "for"), pointFields(one.id, "against"),
          ]),
        ],
        voting?.setup,
      ];
    };
  });
};
