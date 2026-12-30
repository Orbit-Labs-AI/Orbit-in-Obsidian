import {
  conclude, decisionFields, decisionLimits, decisionRefusals, decisions, proposals, propose, sides, standing, turned, updateDecision, vote, wordingOf, type Decision, type DecisionKey, type Point,
} from "../../contracts/decision.ts";
import { sends } from "../../contracts/detail.ts";
import { fields } from "../../contracts/editor.ts";
import { digest, Refusal, undo, type ActId, type Context, type Day, type Draw, type Name, type Of, type Rec, type Revision } from "../../kernel/index.ts";
import {
  AlertBar, Answers, asWritten, counted, h, mount, Native, pair, lastPress, state, toast, UnfoldingAction,
  keepWords, WritingField, type Answer, type Child, type From, type Keep, type Life, type State, type Words,
} from "../../ui/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { ballotWriter, isEmpty, nothing, type Ballot } from "./ballots.ts";
import { effects } from "./effects.ts";
import { why } from "./list.ts";
import type { People } from "./people.ts";
import { managesDecision, poll, showPoll, type Who } from "./poll.ts";
import { proposalKey, turn, type ProposalReads } from "./proposal.ts";

const words = {
  other: ["写下别的答案", "Something else"], remove: ["移除", "Remove"], removed: ["已移除", "Removed"],
  undo: ["撤销", "Undo"], partly: ["部分修改无法撤销。", "Some changes could not be undone."], voted: ["已投票。", "Your vote is in."], withdrawn: ["已撤回你的选票。", "Your vote is withdrawn."],
  decided: ["已决定。", "Decided."], done: ["已决定，后续修改也已完成。", "Decided, and follow-up changes are done."], carried: ["后续修改已完成。", "Follow-up changes are done."],
  save: { zh: "私下保存", en: "Save privately" }, saved: ["建议已私下保存，尚未作出决定。", "Suggestion saved privately. The decision is still open."],
  carry: ["落实结果", "Carry it out"], why: { zh: "为什么选这个答案？可以不写", en: "Why this answer? (optional)" }, own: ["请用 1 到 200 个字写下你的答案。", "Write your answer in 1 to 200 characters."],
} satisfies Record<string, Words | Name>;
function optionText(text: string, number: number): Pick<Answer, "words" | "note"> {
  if (!text.includes("\n")) return { words: asWritten(text) };
  const first = parse(text).roots[0];
  if (first?.kind === "table" || first?.kind === "list") return { words: [`选项 ${number}`, `Option ${number}`], note: asWritten(text) };
  const line = text.slice(0, text.indexOf("\n")).trimEnd();
  const title = new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(line).containing(0)?.segment.trimEnd() ?? line;
  return { words: asWritten(title), note: asWritten(text.slice(title.length).trimStart()) };
}

/** An answer that somebody wrote himself stands in the list like the others. */
const OTHER = "other", OWN = "own:";
type Changes = Omit<Of<typeof updateDecision.input>, "decision">;

export const options = (context: Context, people: People, receipts: ProposalReads, who?: Who): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { item, at } = screen.input as { item: DecisionKey; at?: string | null }, { ground, life } = surface, team = stay.workspace.kind === "team";
    const send = sends(stay, screen.pressed), tick = state(0), error = state<Words | null>(null), changed = state(false), editing = at === "options/edit";
    const choice = state<readonly string[]>([]), pending = state<Ballot | null>(null), writing = state(at === "options/own"), resumingReason = state(at === "options/reason"), ownWords = state(""), again = state("");
    const prefix = digest(JSON.stringify([stay.me, stay.workspace.name, item]));
    const keep = (id: string): Keep => keepWords(ground.host, ["decision", "option", prefix, id], { legacy: `${prefix}:${id}:draft:plain` });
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
    let offered: string | undefined, reviewed: Revision | undefined;
    const showProposal = (draft: Rec<typeof proposals>) => {
      reviewed = draft.$.revision;
      prepared.value = draft;
    };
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
      const now = row && team ? poll(row, stay, context.now(), who) : null;
      const mayUse = row && !nearby.value.some(one => one.key !== item) && turn(row, now, stay.me);
      if (last && (!incoming || !mayUse || !receipts.suggestion(row, now, stay, last))) clear();
      if (!mayUse || !incoming || incoming.$.revision === offered) return;
      const answer = receipts.suggestion(row, now, stay, incoming);
      if (!answer) return;
      offered = incoming.$.revision;
      if (choice.peek().length || editing) return;
      showProposal(incoming);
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
      const frozen = row.archived || Boolean(row.missingPack) || nearby.value.some(one => one.key !== item) || row.$.open.some(one => one.is === "other-value"), wording = wordingOf(row);
      const now = team ? poll(row, stay, context.now(), who) : null, info = now && showPoll(row, now, stay.me, !frozen), outcome = now ? now.outcome : standing(row);
      const owner = !info || managesDecision(info.owner, stay), draft = now?.state === "draft", tied = info && now.state === "tie" ? info.tied : null;
      const voting = info?.canVote === true, deciding = !frozen && turn(row, now, stay.me);
      const source = deciding && prepared.value, preparedBy = source ? { agent: source.answer.by.agent } : undefined;
      const carries = owner && !frozen && now?.state === "decided" && now.count.decidedBy === "votes";
      const name = (id: string): Words => pair(people.listed(id, stay));

      const ballots = info?.ballots ?? [], tally = (voters: readonly string[]) => now && !draft ? { count: counted(voters.length, "票", "vote", "votes"), share: ballots.length ? voters.length / ballots.length : 0, names: voters.map(name) } : undefined;
      const own = [...new Set([...ballots.flatMap(one => one.words ? [one.words] : []), ...outcome?.words ? [outcome.words] : []])];
      const points = (id: string) => (["for", "against"] as const).flatMap(side => row.points.filter(one => one.option === id && one.side === side).map(one => ({ side, words: asWritten(one.words) })));
      const answers: Answer[] = [
        ...row.options.map((one, index) => ({ id: one.id, ...optionText(one.words, index + 1), points: points(one.id), tally: tally(ballots.filter(b => b.options.includes(one.id)).map(b => b.voter)), out: deciding && !!tied && !tied.includes(one.id), won: !!outcome?.options.includes(one.id) })),
        ...own.map((text, index) => ({ id: OWN + text, ...optionText(text, row.options.length + index + 1), tally: tally(ballots.filter(b => b.words === text).map(b => b.voter)), out: deciding && !!tied && !(tied.includes(OTHER) && info!.other === text), won: outcome?.words === text })),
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
        changed.value = false;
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
        const review = row.$.revision;
        const begin = (base: { text: string; revision: string }) => {
          if (active.ended) return;
          const box = context.use(fields)(active).composer(element, {
            label, hint: stay.say(words.why), shape: "short", draft: ["decision", prefix], base, sendLabel: act, sendEmpty: act,
            ...deciding && { more: [{ id: propose.id, label: stay.say(words.save) }] },
            onCancel: () => {
              if (prepared.peek()) { void box.discard(); ownWords.value = ""; }
              clear();
            },
            send: async (reason, { action }) => {
              if (active.ended) return refused(pair(decisionRefusals.changed));
              const event = pressed(), answer = latest.given(), apply = follows.input();
              if (!answer) return refused(words.own);
              try {
                const input = { decision: item, wording, ...answer, reason, ...apply && { apply } };
                if (action === propose.id) {
                  const version = reviewed;
                  if (!deciding || stay.get(proposals, key)?.$.revision !== version) return refused(pair(decisionRefusals.changed));
                  const { act } = await send({ by: propose, input: { ...input, review }, expect: version ? [review, version] : [review] }, event);
                  const saved = stay.get(proposals, key);
                  if (!saved || saved.$.last.act !== act || !receipts.suggestion(row, now, stay, saved)) return refused(pair(decisionRefusals.changed));
                  showProposal(saved);
                  toast(ground, { key: `${item}:done`, text: words.saved });
                  return { done: true, base: { text: reason, revision: saved.$.revision } };
                }
                if (action !== "send") return refused(pair(decisionRefusals.changed));
                const current = latest.row, draft = prepared.peek();
                const { act } = await send({ by: conclude, input: { ...input, ...team && { review: current.$.revision }, ...draft && { preparedBy: { agent: draft.answer.by.agent }, preparedVersion: digest(draft.$.revision) }, ...!current.again && again.peek() && { again: again.peek() as Day } }, expect: [current.$.revision] }, event);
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
        else if (!row.reason.length) begin({ text: "", revision: review });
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
        return h(WritingField, {
          key: id, label, place: "slip", first: id === (row.options[0]?.id ?? "new"), lines: "one", ...!drop && { placeholder: label }, value: entries.get(id)!, keep: keep(id), clears: !drop,
          validate: (text: string) => !text.trim() && drop ? ["请写下内容", "Enter some text"] : undefined,
          onCommit: async (text: string) => { if (text.trim()) await update(change(text)); },
        });
      };
      const change = (id: string, label: Words, of: "options" | "points") => {
        const drop = { [of]: { remove: [id] } };
        return { words: label, field: input(id, label, text => ({ [of]: { words: [{ id, words: text }] } }), drop), end: h(UnfoldingAction, { label: words.remove, icon: "x", words: "icon", onPress: ({ event }: From) => update(drop, event) }) };
      };
      const fresh = (id: string, label: Words, change: (text: string) => Changes) => ({ words: label, field: input(id, label, change) });
      const inWriting = (): readonly Answer[] => [
        ...row.options.map(({ id }) => ({ id, ...change(id, pair(decisionFields.options), "options"), points: (["for", "against"] as const).flatMap(side => [
          ...row.points.filter(one => one.option === id && one.side === side).map(one => ({ side, ...change(one.id, pair(sides[side]), "points") })),
          { side, ...fresh(id + side, side === "for" ? ["添加优点", "Add a point for"] : ["添加缺点", "Add a point against"], text => ({ points: { add: [{ option: id, side, words: text }] } })) },
        ]) })),
        { id: "new", ...fresh("new", ["新选项，按回车添加", "New option, Enter to add"], text => ({ options: { add: [{ words: text }] } })) },
      ];
      const chosen = choice.value, settling = deciding && chosen.length > 0, writes = owner && !frozen && (now ? draft : !outcome), written = writes && !settling && (editing || !row.options.length);
      return [
        error.value && h(AlertBar, { text: error.value, tone: "crit", onDismiss: () => { error.value = null; } }),
        changed.value && deciding && h(AlertBar, { text: pair(decisionRefusals.reworded), onDismiss: () => { changed.value = false; } }),
        written ? h(Answers, { key: "written", label: pair(decisionFields.options), answers: inWriting(), chosen: [] }) : (row.options.length > 0 || own.length > 0 || deciding) && h(Answers, {
          key: "answers", label: pair(decisionFields.options), answers, several, chosen: deciding ? chosen : voting && writing.value ? [...several ? idsOf(stands) : [], OTHER] : idsOf(stands), ...voting ? { onPick: press } : deciding ? { onPick: choose } : {},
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
        settling && chosen[0] === OTHER && h(WritingField, { key: "words", lines: "one", value: ownWords, label: words.other, keep: keep("own") }),
        (settling || carries) && follows.draw(row, settling ? { ...!row.again && { again }, ...preparedBy && { by: pair(people.name(stay.me, stay, preparedBy.agent)) } } : undefined),
        (settling || resumingReason.value && (deciding || carries) || carries && follows.changes) && settle(),
        written && h(Native, { key: "begin", mount: (_: HTMLElement, active: Life) => { active.frame(() => { if (!row.options.length || screen.el.ownerDocument.defaultView?.matchMedia("(hover: hover)").matches) screen.el.querySelector<HTMLElement>("[data-first]")?.focus(); }); } }),
      ];
    };
  });
};
