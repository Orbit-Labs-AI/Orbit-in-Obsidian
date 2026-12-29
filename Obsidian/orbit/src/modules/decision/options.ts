import {
  conclude, decisionFields, decisionLimits, decisionRefusals, decisions, proposals, sides, standing, turned, updateDecision, vote, wordingOf, type Decision, type DecisionKey, type Point,
} from "../../contracts/decision.ts";
import { sends } from "../../contracts/detail.ts";
import { fields } from "../../contracts/editor.ts";
import { digest, Refusal, undo, type ActId, type Context, type Day, type Draw, type Name, type Of, type Rec } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, Answers, asWritten, Button, counted, h, mount, Native, pair, PlainField, lastPress, state, toast, UnfoldingAction,
  type Answer, type Child, type From, type Keep, type Life, type State, type Words,
} from "../../ui/index.ts";
import { ballotWriter, isEmpty, nothing, type Ballot } from "./ballots.ts";
import { effects } from "./effects.ts";
import { why } from "./list.ts";
import type { People } from "./people.ts";
import { poll, showPoll } from "./poll.ts";
import { proposalKey, turn, type ProposalReads } from "./proposal.ts";

const words = {
  other: ["写下别的答案", "Something else"], edit: ["编辑选项和优缺点", "Edit options and points"], ready: ["编辑完了", "Done editing"], remove: ["移除", "Remove"], removed: ["已移除", "Removed"],
  undo: ["撤销", "Undo"], partly: ["有些改动无法撤销。", "Some changes could not be undone."], voted: ["已投票。", "Your vote is in."], withdrawn: ["已撤回你的选票。", "Your vote is withdrawn."],
  decided: ["已决定。", "Decided."], done: ["已决定，后续改动也已完成。", "Decided, and what follows is done."], carried: ["后续改动已完成。", "What follows is done."],
  carry: ["落实结果", "Carry it out"], why: { zh: "为什么这样决定？可以不写", en: "Why? You can leave it out" }, own: ["请用 1 到 200 个字写下你的答案。", "Write your answer in 1 to 200 characters."],
} satisfies Record<string, Words | Name>;
/** An answer that somebody wrote himself stands in the list like the others. */
const OTHER = "other", OWN = "own:";
type Changes = Omit<Of<typeof updateDecision.input>, "decision">;

export const options = (context: Context, people: People, receipts: ProposalReads): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { item, at } = screen.input as { item: DecisionKey; at?: string | null }, { ground, life } = surface, team = stay.workspace.kind === "team";
    const send = sends(stay, screen.pressed), tick = state(0), error = state<Words | null>(null), changed = state(false), editing = state(false);
    const choice = state<readonly string[]>([]), pending = state<Ballot | null>(null), writing = state(at === "options/own"), resumingReason = state(at === "options/reason"), ownWords = state(""), again = state("");
    const prefix = digest(JSON.stringify([stay.me, stay.workspace.name, item]));
    const keep = (id: string): Keep => ({
      read: key => ground.host.keep.read(`${prefix}:${id}:${key}`),
      write: (key, value) => ground.host.keep.write(`${prefix}:${id}:${key}`, value),
    });
    const entries = new Map<string, State<string>>(), nearby = surface.live<Decision>(decisions, { where: (row: Decision) => row.key === item || row.replaces.includes(item) });
    const current = () => nearby.value.find(one => one.key === item);
    const write = ballotWriter(stay, send), follows = effects(stay, life, people, current, keep("follow-up"));
    stay.on(turned, ({ decision }) => { if (decision === item) tick.value++; });
    life.own(people.follow(stay, () => { tick.value++; }));
    let shown = "";
    /** What stood on the page when it was drawn last: a press answers what the person saw. */
    let latest: { readonly row: Decision; readonly given: () => Pick<Of<typeof conclude.input>, "outcome" | "words"> | null; readonly carries: boolean };
    life.effect(() => {
      const row = current(), wording = row && wordingOf(row);
      if (wording !== shown || row && standing(row)) {
        changed.value = !!choice.peek().length && !!row && !standing(row);
        choice.value = [];
        shown = wording ?? "";
      }
      for (const one of [...row?.options ?? [], ...row?.points ?? []]) {
        const value = entries.get(one.id);
        if (value) value.value = one.words; else entries.set(one.id, state(one.words));
      }
    });
    const key = proposalKey(item, stay.me), available = surface.live<Rec<typeof proposals>>(proposals, { where: (draft: Rec<typeof proposals>) => draft.key === key });
    const prepared = state<Rec<typeof proposals> | undefined>(undefined);
    let offered: string | undefined;
    const clear = () => {
      if (ownWords.peek() === prepared.peek()?.answer.words) ownWords.value = "";
      choice.value = [];
      resumingReason.value = false;
      prepared.value = undefined;
      follows.clear();
    };
    life.effect(() => {
      void tick.value;
      const row = current(), incoming = available.value[0], last = prepared.peek();
      const now = row && team ? poll(row, stay, context.now()) : null;
      const mayUse = row && !nearby.value.some(one => one.key !== item) && turn(row, now, stay.me);
      if (last && (!incoming || !mayUse || !receipts.suggestion(row, now, stay, last))) clear();
      if (!mayUse || !incoming || incoming.$.revision === offered) return;
      const answer = receipts.suggestion(row, now, stay, incoming);
      if (!answer) return;
      offered = incoming.$.revision;
      if (choice.peek().length || editing.peek()) return;
      prepared.value = incoming;
      if (answer.words) ownWords.value = answer.words;
      choice.value = answer.words ? [now?.state === "tie" ? OWN + answer.words : OTHER] : answer.outcome!;
      follows.fill(answer.apply, incoming.answer.checks);
    });
    life.on(screen.el, "keydown", event => {
      if (event.key === "Escape" && (choice.peek().length || writing.peek() || resumingReason.peek()) && !event.isComposing) { event.preventDefault(); event.stopPropagation(); clear(); writing.value = false; }
    });

    const done = (act: ActId, text: Words) => toast(ground, { key: `${item}:done`, text, action: { label: words.undo, onPress: async ({ event }) => {
      try { if ((await send({ by: undo, input: { act } }, event)).out.kept.length) toast(ground, { text: words.partly }); }
      catch (failure) { toast(ground, { text: why(failure), tone: "warn" }); }
    } } });
    /** One press votes, and Undo casts what stood before: a ballot can't be taken out of the history. */
    const cast = async (row: Decision, ballot: Ballot, before: Ballot, event: unknown): Promise<void> => {
      pending.value = ballot;
      error.value = null;
      try {
        if (!await write(row, ballot, event)) return;
        const now = pending.peek() ?? ballot;
        writing.value = false;
        toast(ground, { key: `${item}:done`, text: isEmpty(now) ? words.withdrawn : words.voted, action: { label: words.undo, onPress: ({ event }) => { const row = current(); return row && cast(row, before, now, event).catch(() => {}); } } });
        pending.value = null;
      } catch (failure) { pending.value = null; error.value = why(failure); throw failure; }
    };
    const refused = ([zh, en]: Words) => ({ failed: stay.say({ zh, en }) }), failed = (failure: unknown) => refused(why(failure));

    return () => {
      const row = current();
      void tick.value;
      if (!row || row.$.open.some(one => one.is === "unreadable" || one.is === "incomplete")) return null;
      const frozen = row.archived || nearby.value.some(one => one.key !== item) || row.$.open.some(one => one.is === "other-value"), wording = wordingOf(row);
      const now = team ? poll(row, stay, context.now()) : null, info = now && showPoll(row, now, stay.me, !frozen), outcome = now ? now.outcome : standing(row);
      const owner = !info || info.owner === stay.me, draft = now?.state === "draft", tied = info && now.state === "tie" ? info.tied : null;
      const voting = info?.canVote === true, deciding = !frozen && turn(row, now, stay.me);
      const source = deciding && prepared.value, preparedBy = source ? { agent: source.answer.by.agent } : undefined;
      const carries = owner && !frozen && now?.state === "decided" && now.count.decidedBy === "votes";
      const name = (id: string): Words => pair(people.listed(id, stay));

      const ballots = info?.ballots ?? [], tally = (voters: readonly string[]) => now && !draft ? { count: counted(voters.length, "票", "vote", "votes"), share: ballots.length ? voters.length / ballots.length : 0, names: voters.map(name) } : undefined;
      const own = [...new Set([...ballots.flatMap(one => one.words ? [one.words] : []), ...outcome?.words ? [outcome.words] : []])];
      const note = (id: string): Words | undefined => {
        const both = (["zh", "en"] as const).map(language => (["for", "against"] as const).flatMap(side => {
          const all = row.points.filter(one => one.option === id && one.side === side).map(one => one.words);
          return all.length ? [`${sides[side][language]}${language === "zh" ? "：" : ": "}${all.join(language === "zh" ? "；" : "; ")}`] : [];
        }).join(" · ")) as [string, string];
        return both[0] ? both : undefined;
      };
      const answers: Answer[] = [
        ...row.options.map(one => ({ id: one.id, words: asWritten(one.words), note: note(one.id), tally: tally(ballots.filter(b => b.options.includes(one.id)).map(b => b.voter)), out: deciding && !!tied && !tied.includes(one.id), won: !!outcome?.options.includes(one.id) })),
        ...own.map(text => ({ id: OWN + text, words: asWritten(text), tally: tally(ballots.filter(b => b.words === text).map(b => b.voter)), out: deciding && !!tied && !(tied.includes(OTHER) && info!.other === text), won: outcome?.words === text })),
        ...voting && row.own || deciding && !tied ? [{ id: OTHER, words: words.other }] : [],
      ];
      if (outcome) answers.sort((a, b) => Number(b.won ?? false) - Number(a.won ?? false));

      const mine: Ballot = ballots.find(b => b.voter === stay.me) ?? nothing, stands = pending.value ?? mine, idsOf = ({ options, words }: Ballot) => [...options, ...words ? [OWN + words] : []];
      const inOrder = (ids: readonly string[]) => row.options.filter(one => ids.includes(one.id)).map(one => one.id);
      const press = (id: string, event: Event) => {
        if (id === OTHER) { writing.value = !writing.peek(); return; }
        const from = pending.peek() ?? mine, text = id.startsWith(OWN) ? id.slice(OWN.length) : "", had = idsOf(from).includes(id);
        const next: Ballot = !row.several ? had ? nothing : text ? { options: [], words: text } : { options: [id], words: "" }
          : text ? { ...from, words: had ? "" : text } : { ...from, options: inOrder(had ? from.options.filter(one => one !== id) : [...from.options, id]) };
        cast(row, next, mine, event).catch(() => {});
      };
      const several = row.several && (voting || deciding && !tied) || deciding && (choice.value.length > 1);
      const choose = (id: string) => {
        changed.value = editing.value = false;
        const had = choice.peek(), free = (one: string) => one === OTHER || one.startsWith(OWN);
        choice.value = had.includes(id) ? had.filter(one => one !== id) : several && !free(id) ? [...had.filter(one => !free(one)), id] : [id];
      };

      /** The answer in the words of the operation, or what is still missing. */
      const given = (): Pick<Of<typeof conclude.input>, "outcome" | "words"> | null => {
        if (carries) return outcome!.words ? { words: outcome!.words } : { outcome: outcome!.options };
        const [first = ""] = choice.peek(), text = first === OTHER ? ownWords.peek().trim() : first.startsWith(OWN) ? first.slice(OWN.length) : null;
        return text === null ? { outcome: inOrder(choice.peek()) } : text && text.length <= decisionLimits.option ? { words: text } : null;
      };
      const settle = (): Child => h(Native, { key: `settle:${wording}`, mount: (element: HTMLElement, active: Life) => {
        const pressed = lastPress(element, active), label = stay.say(decisionFields.reason), act = stay.say(carries ? { zh: words.carry[0], en: words.carry[1] } : conclude.name);
        const begin = (base?: { text: string; revision: string }) => {
          if (active.ended) return;
          const box = context.use(fields)(active).composer(element, {
            label, hint: stay.say(words.why), shape: "short", draft: ["decision", prefix], ...base && { base }, sendLabel: act, sendEmpty: act, onCancel: clear,
            send: async reason => {
              const event = pressed(), answer = latest.given(), { row } = latest, apply = follows.input();
              if (!answer) return refused(words.own);
              try {
                const { act } = await send({ by: conclude, input: { decision: item, wording, ...team && { review: row.$.revision }, ...answer, reason, ...source && { preparedBy: { agent: source.answer.by.agent }, preparedVersion: digest(source.$.revision) }, ...!row.again && again.peek() && { again: again.peek() as Day }, ...apply && { apply } }, expect: [row.$.revision] }, event);
                if (act) done(act, latest.carries ? words.carried : apply ? words.done : words.decided);
                clear();
                ownWords.value = again.value = "";
                return { done: true };
              } catch (failure) {
                if (failure instanceof Refusal && failure.code === "task-changed") follows.refresh();
                return failed(failure);
              }
            },
          });
          active.frame(() => { if (resumingReason.peek()) box.field.focus(); element.scrollIntoView({ block: "nearest" }); });
        };
        if (source) begin({ text: source.answer.reason, revision: source.$.revision });
        else if (!row.reason.length) begin();
        else void stay.text(decisions, item, "reason").then(begin, failure => { if (!active.ended) error.value = why(failure); });
      } });
      latest = { row, given, carries };

      const update = async (change: Changes, event?: Event) => {
        try {
          const { act } = await send({ by: updateDecision, input: { decision: item, ...change }, expect: [row.$.revision] }, event);
          error.value = null;
          if (act && event) done(act, words.removed);
        } catch (failure) { error.value = why(failure); throw failure; }
      };
      const input = (id: string, label: Words, change: (text: string) => Changes, drop?: Changes) => {
        if (!entries.has(id)) entries.set(id, state(""));
        return h(PlainField, {
          key: id, label, first: id === "new", kind: "words", value: entries.get(id)!, keep: keep(id), clears: !drop,
          validate: (text: string) => !text.trim() && drop ? ["请写下内容", "Enter some text"] : undefined,
          onCommit: async (text: string) => { if (text.trim()) await update(change(text)); },
        });
      };
      const change = (id: string, label: Words, point = false) => {
        const field = point ? "points" : "options", drop = { [field]: { remove: [id] } };
        return h(ActionRow, { key: id, label, end: h(UnfoldingAction, { label: words.remove, icon: "minus", onPress: ({ event }: From) => update(drop, event) }) },
          input(id, label, text => ({ [field]: { words: [{ id, words: text }] } }), drop));
      };
      const pointFields = (id: string, side: Point["side"]) => [
        ...row.points.filter(one => one.option === id && one.side === side).map(one => change(one.id, pair(sides[side]), true)),
        input(id + side, side === "for" ? ["添加优点", "Add a point for"] : ["添加缺点", "Add a point against"], text => ({ points: { add: [{ option: id, side, words: text }] } })),
      ];
      const chosen = choice.value, settling = deciding && chosen.length > 0, writes = owner && !frozen && (now ? draft : !outcome), empty = writes && !row.options.length && !settling;
      return [
        error.value && h(AlertBar, { text: error.value, tone: "crit", onDismiss: () => { error.value = null; } }),
        changed.value && deciding && h(AlertBar, { text: pair(decisionRefusals.reworded), onDismiss: () => { changed.value = false; } }),
        (row.options.length > 0 || own.length > 0 || deciding) && h(Answers, {
          label: pair(decisionFields.options), answers, several, chosen: deciding ? chosen : voting && writing.value ? [...several ? idsOf(stands) : [], OTHER] : idsOf(stands), ...voting ? { onPick: press } : deciding ? { onPick: choose } : {},
        }),
        voting && writing.value && h(Native, { key: "own", mount: (element: HTMLElement, active: Life) => {
          const pressed = lastPress(element, active), label = stay.say({ zh: words.other[0], en: words.other[1] });
          context.use(fields)(active).composer(element, {
            label, hint: label, shape: "line", enter: "send", draft: ["decision", prefix, "own"], sendLabel: stay.say(vote.name), onCancel: () => { writing.value = false; },
            send: async typed => {
              const text = typed.trim(), { row } = latest;
              if (!text || text.length > decisionLimits.option) return refused(words.own);
              try { await cast(row, { options: row.several ? stands.options : [], words: text }, mine, pressed()); return { done: true }; } catch (failure) { return failed(failure); }
            },
          }).field.focus();
        } }),
        settling && chosen[0] === OTHER && h(PlainField, { key: "words", kind: "words", value: ownWords, label: words.other, keep: keep("own") }),
        (settling || carries) && follows.draw(row, settling && !row.again ? again : null, preparedBy && pair(people.name(stay.me, stay, preparedBy.agent))),
        (settling || resumingReason.value && (deciding || carries) || carries && follows.changes) && settle(),
        writes && !settling && [
          editing.value && row.options.map(one => [change(one.id, pair(decisionFields.options)), pointFields(one.id, "for"), pointFields(one.id, "against")]),
          (editing.value || empty) && input("new", ["新选项，按回车添加", "New option, Enter to add"], text => ({ options: { add: [{ words: text }] } })),
          (editing.value || empty) && h(Native, { key: "begin", mount: (_: HTMLElement, active: Life) => { active.frame(() => screen.el.querySelector<HTMLElement>("input[data-first]")?.focus()); } }),
          row.options.length > 0 && h(ActionRow, { label: pair(decisionFields.options) }, h(Button, { label: editing.value ? words.ready : words.edit, icon: editing.value ? "check" : "pencil", onPress: () => { editing.value = !editing.value; } })),
        ],
      ];
    };
  });
};
