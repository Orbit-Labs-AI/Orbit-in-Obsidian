import {
  conclude, correctWording, decisionFields, decisionRefusals, decisions, objectToDecision, reword, startVote, turned, vote, withdraw,
  wordingOf, type Decision,
} from "../../contracts/decision.ts";
import type { Send } from "../../contracts/detail.ts";
import { fields } from "../../contracts/editor.ts";
import { digest, Refusal, type Context, type Stay } from "../../kernel/index.ts";
import {
  ActionRow, Advanced, AlertBar, asWritten, Button, Checkbox, counted, Disclosure, h, Native, PlainField, Segmented, sentence, state,
  type Child, type From, type Keep, type Life, type Option, type State, type Words,
} from "../../ui/index.ts";
import { application } from "./apply.ts";
import { pair, why } from "./list.ts";
import { poll, showPoll } from "./poll.ts";

const other = "other", own: Words = ["自己的答案", "My own answer"];
const names = (people: string) => [...new Set(people.split(/[,，、\s]+/u).filter(Boolean))];

type Pick = { row: Decision; ids: readonly string[]; words: string; event: unknown };

export function ballotWriter(stay: Stay, send: Send) {
  let writing = false, waiting: Pick | undefined;
  const take = () => { const next = waiting; waiting = undefined; return next; };
  const save = async ({ row, ids, words, event }: Pick): Promise<void> => {
    const decision = row.key, wording = wordingOf(row);
    const done = await send({ by: vote, input: { decision, wording, options: ids, ...words && { words } }, expect: [row.$.revision] }, event);
    const next = take();
    if (!next || next.words === words && next.ids.join() === ids.join()) return;
    const after = stay.get(decisions, decision);
    if (!after || !done.act || stay.wrote(decisions, decision, "ballots", stay.me)?.act !== done.act || wordingOf(after) !== wordingOf(next.row)) {
      throw new Refusal("changed", decisionRefusals.changed);
    }
    await save({ ...next, row: after });
  };
  return async (row: Decision, ids: readonly string[], words: string, event: unknown) => {
    if (writing) { waiting = { row, ids, words, event }; return; }
    writing = true;
    try { await save({ row, ids, words, event }); }
    finally { writing = false; waiting = undefined; }
  };
}

export function teamOptions(context: Context, stay: Stay, send: Send, keep: (id: string) => Keep, error: State<Words | null>, life: Life, current: () => Decision | undefined) {
  const tick = state(0), selected = state(""), writeIn = state(""), objection = state(""), editing = state(false);
  const voters = state(""), breaker = state(""), quorum = state(""), several = state(false), allowOwn = state(false), majority = state(false);
  const choices = new Map<string, State<boolean>>(), edits = new Map<string, State<string>>();
  const write = ballotWriter(stay, send);
  let ballot = "", original = "", rules = "";
  stay.on(turned, ({ decision }) => { if (current()?.key === decision) tick.value++; });
  const check = (id: string) => {
    if (!choices.has(id)) choices.set(id, state(false));
    return choices.get(id)!;
  };
  const edit = (id: string, initial: string) => {
    if (!edits.has(id)) edits.set(id, state(initial));
    return edits.get(id)!;
  };
  life.effect(() => {
    const row = current();
    if (!row) return;
    const config = JSON.stringify([row.voters, row.tieBreaker, row.quorum, row.several, row.own, row.majority]);
    if (config !== rules) {
      rules = config;
      voters.value = row.voters.join(", "); breaker.value = row.tieBreaker ?? "";
      quorum.value = String(row.quorum ?? 1); several.value = row.several; allowOwn.value = row.own; majority.value = row.majority;
    }
    const mine = row.ballots[stay.me]?.at(-1), wording = wordingOf(row), key = digest(JSON.stringify([mine, wording, row.asked]));
    if (ballot !== key) {
      ballot = key;
      const shown = row.asked && poll(row, stay, context.now()).count.tally.ballots.find(b => b.voter === stay.me);
      selected.value = shown && shown.choices[0] || "";
      writeIn.value = shown && shown.otherText || "";
      for (const id of [...row.options.map(o => o.id), other]) check(id).value = !!shown && shown.choices.includes(id);
    }
  });
  const prose = (id: string, label: Words, value: State<string>) => h(Native, {
    key: id, mount: (element: HTMLElement, active: Life) => {
      const saved = keep(id), draft = saved.read("text");
      if (typeof draft === "string" && draft) value.value = draft;
      const title = stay.say({ zh: label[0], en: label[1] });
      const field = context.use(fields)(active).field(element, {
        label: title, hint: title, text: value.peek(), shape: "line",
        onInput: () => { value.value = field.text; saved.write("text", field.text); },
        onSubmit: () => {},
      });
    },
  });
  const apply = application(stay, send, life, current, keep, prose, error);
  return (row: Decision, frozen: boolean, notes: (id: string) => string[]) => {
    tick.value;
    const now = poll(row, stay, context.now()), info = showPoll(row, now, stay.me, !frozen);
    const decision = row.key, wording = wordingOf(row), review = row.$.revision, expect = [review];
    const owner = info.owner === stay.me && !frozen, draft = now.state === "draft", open = now.state === "open";
    const deciding = !frozen && (now.state === "tie" && info.tieBreaker === stay.me || now.state === "unanswered" && owner);
    const button = (label: Words, act: (event: Event) => PromiseLike<unknown>, main = false, blocked?: Words) => h(Button, {
      label, tone: main ? "main" : "quiet", blocked,
      onPress: async ({ event }: From) => {
        try { error.value = null; await act(event); }
        catch (failure) { error.value = why(failure); }
      },
    });
    const setup = owner && draft && [
      h(Advanced, { place: "decision.rules", holds: ["投票人、最低人数、答法和平票拍板人", "Voters, quorum, answers and tie-breaker"] },
        h(PlainField, { label: ["投票人", "Voters"], note: ["填写成员 ID，用逗号隔开。留空邀请所有人。", "Member IDs, separated by commas. Leave empty for everyone."], value: voters, keep: keep("voters") }),
        h(PlainField, { label: ["至少几人投票", "Minimum voters"], kind: "number", value: quorum, keep: keep("quorum") }),
        h(PlainField, { label: ["平票拍板人", "Tie-breaker"], note: ["填成员 ID。留空由发起人拍板。", "Member ID. Leave empty for the owner."], value: breaker, keep: keep("breaker") }),
        h(Checkbox, { label: ["可多选", "Allow several choices"], checked: several, onChange: value => { if (value) majority.value = false; } }),
        !several.value && h(Checkbox, { label: ["须获过半数选票", "Require a majority"], checked: majority }),
        h(Checkbox, { label: ["允许填写其他答案", "Allow write-ins"], checked: allowOwn })),
      button(pair(startVote.name), event => send({ by: startVote, input: { decision, review, rules: {
        voters: names(voters.peek()), quorum: Number(quorum.peek()), tieBreaker: breaker.peek().trim() || null, several: several.peek(), own: allowOwn.peek(), majority: majority.peek(),
      } }, expect }, event), true, row.options.length < 2 ? pair(decisionRefusals["two-options"]) : undefined),
    ];
    const me = info.ballots.find(one => one.voter === stay.me);
    const display = (id: string) => id === stay.me ? stay.say({ zh: "我", en: "me" }) : id;
    const namesOf = (ids: readonly string[]) => ids.map(display).join(stay.say({ zh: "、", en: ", " }));
    const people = (id: string) => info.ballots.filter(b => id === other ? !!b.words : b.options.includes(id)).map(b => b.voter);
    const choice = (id: string, label: Words): Option => {
      const who = people(id);
      const count = counted(who.length, "票", "vote", "votes"), note = [namesOf(who), ...notes(id)].filter(Boolean).join(" · ");
      return { id, label, note: note ? [count[0] + " · " + note, count[1] + " · " + note] : count };
    };
    const choices = row.options.map(({ id, words }) => choice(id, asWritten(words)));
    if (info.own) choices.push(choice(other, own));
    const cast = async (event: Event, ids: string[]) => {
      try {
        const words = ids.includes(other) ? writeIn.peek().trim() : "";
        if (ids.includes(other) && !words) { error.value = ["请写下自己的答案", "Write your answer first"]; return; }
        await write(row, ids.filter(id => id !== other), words, event);
        keep("own:" + wording).write("text", null);
        error.value = null;
      } catch (failure) {
        selected.value = me?.options[0] ?? (me?.words ? other : "");
        error.value = why(failure);
      }
    };
    const showOwn = info.several ? check(other).value : selected.value === other;
    const choose: Child = info.canVote ? [
      info.several ? choices.map(({ id, label, note }) => h(Checkbox, { key: id, label, note, checked: check(id) })) :
        h(Segmented, { value: selected, along: "column", label: pair(vote.name), options: choices,
          onPick: (id, event) => { if (id !== other) void cast(event, [id]); } }),
      showOwn && prose("own:" + wording, own, writeIn),
      (info.several || showOwn) && button(pair(vote.name), event => cast(event, choices.filter(o => info.several ? check(o.id).peek() : o.id === selected.peek()).map(o => o.id)), true),
    ] : choices.map(({ label, note }) => [
      sentence(["{answer}", "{answer}"], { answer: label }),
      !!note?.[0] && sentence(["{note}", "{note}"], { note }, "side"),
    ]);
    const change = async (kind: typeof correctWording | typeof reword, event: Event) => {
      const options = row.options.map(o => ({ id: o.id, words: edit(o.id, o.words).peek() })).filter(o => row.options.find(v => v.id === o.id)!.words !== o.words);
      await send({ by: kind, input: { decision, wording: original, options, question: edit("question", row.question).peek() }, expect }, event);
      for (const id of edits.keys()) keep(original + id).write("text", null);
      edits.clear(); editing.value = false;
    };
    const team: Child = !draft && [
      info.revote.includes(stay.me) && h(AlertBar, { text: ["问题变了，原来的票不再计入。请重新投票。", "The question changed. Your earlier ballot no longer counts. Vote again."] }),
      !deciding && choose,
      ...info.ballots.filter(b => b.words).map(b => sentence(["{who}：{words}", "{who}: {words}"], { who: asWritten(display(b.voter)), words: asWritten(b.words) })),
      me && h(ActionRow, { label: pair(vote.name) },
        sentence(["我投了 {answer} · {time}", "My vote: {answer} · {time}"], {
          answer: asWritten([...me.labels, me.words].filter(Boolean).join(", ")), time: asWritten(new Date(me.at).toLocaleString(stay.say({ zh: "zh-CN", en: "en" }))),
        }, "side"),
        info.canVote && button(pair(withdraw.name), event => send({ by: withdraw, input: { decision, wording }, expect }, event))),
      info.missing?.length && open ? sentence(["未投票：{names}", "Not yet voted: {names}"], { names: asWritten(namesOf(info.missing)) }, "side") : null,
      sentence(["{total} 人已投，至少需 {n} 人 · 拍板：{who}", "{total} voted, minimum {n} · Tie-breaker: {who}"], { total: asWritten(String(info.ballots.length)), n: asWritten(String(info.quorum)), who: asWritten(display(info.tieBreaker)) }, "side"),
      !!info.extensions && sentence(["已延期 {n} 次，每次三天", "Three-day extensions: {n}"], { n: asWritten(String(info.extensions)) }, "side"),
      ...info.excluded.map(b => sentence(["未计入：{person} · {answer}", "Not counted: {person} · {answer}"], { person: asWritten(display(b.voter)), answer: asWritten([...b.labels, b.words].filter(Boolean).join(", ")) })),
      ...info.ballots.filter(b => b.late).map(b => sentence(["{person} 在截止后改了票，仍计入原票。", "{person} changed their vote after the deadline. The earlier ballot counts."], { person: asWritten(display(b.voter)) })),
      owner && open && h(ActionRow, { label: pair(vote.name) },
        button(["结束投票", "End the vote"], event => send({ by: conclude, input: { decision, wording, review }, expect }, event), false, info.ballots.length < info.quorum ? pair(decisionRefusals["too-few"]) : undefined),
        h(Button, { label: ["修改措辞", "Edit wording"], onPress: () => { original = wording; editing.value = !editing.value; } })),
      owner && editing.value && [
        sentence(["已有 {n} 张选票。更正会保留选票，重新提问需要大家再投。", "{n} ballots. A correction keeps them. Asking anew requests fresh votes."], { n: asWritten(String(info.ballots.length)) }),
        prose(original + "question", pair(decisionFields.question), edit("question", row.question)),
        ...row.options.map(o => prose(original + o.id, pair(decisionFields.options), edit(o.id, o.words))),
        h(ActionRow, { label: pair(decisionFields.question) }, button(pair(correctWording.name), e => change(correctWording, e)), button(pair(reword.name), e => change(reword, e))),
      ],
      owner && now.state === "decided" && apply(row),
      !!now.outcome && !frozen && [
        ...info.objections.map(o => sentence(["{who} 的异议：{words}", "{who} objects: {words}"], { who: asWritten(display(o.person)), words: asWritten(o.words) })),
        h(Disclosure, { label: pair(objectToDecision.name), place: "decision.objection", folds: [{ id: "objection", says: pair(objectToDecision.name), draw: () => [prose("objection:" + wording, pair(objectToDecision.name), objection),
          button(pair(objectToDecision.name), async event => {
            await send({ by: objectToDecision, input: { decision, wording, review, words: objection.peek() }, expect }, event);
            keep("objection:" + wording).write("text", null);
            objection.value = "";
          })] }] }),
      ],
    ];
    return { setup, team, deciding, owner, draft, tied: now.state === "tie" ? info.tied : null, other: info.other };
  };
}
