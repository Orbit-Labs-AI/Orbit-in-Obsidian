import { commentOf } from "../../contracts/comment.ts";
import type { FileKey } from "../../contracts/document.ts";
import {
  askBoxDialog, noWish, openAskBox, type AnswerPlace, type Asker, type Handle, type Recipient, type Send, type Wish,
} from "../../contracts/mention.ts";
import { whyNot } from "../../contracts/agent.ts";
import { Refusal, type Context, type Draw, type Eye, type Gesture, type Of } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { shorten } from "../../shared/old.ts";
import { find, placeOf, read as readPlace, spanOf, spotOf, type FileKey as PlaceFile, type Place } from "../../shared/markdown/place.ts";
import {
  ActionRow, asWritten, Button, h, mount, pair, Picker, screens, Segmented, sentence, state, toast,
  WritingField, type Child, type Live, type PickerOption, type Screens, type Words,
} from "../../ui/index.ts";
import { nameOf, type AgentRow } from "./list.ts";
import type { NoteCalls } from "./note-calls.ts";
import type { Going } from "./strip.ts";
import { seatOf } from "./waiting.ts";
import { refusals, words } from "./words.ts";

type BoxInput = Of<typeof askBoxDialog.input>;
const HERE = "" as PlaceFile;
const PREVIEW = 120;

const shortPassage = (text: string): string => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > PREVIEW ? `${shorten(one, PREVIEW)}…` : one;
};

const placeOptions: readonly { readonly id: AnswerPlace; readonly label: Words }[] = [
  { id: "below", label: ["写在下方", "Put below"] },
  { id: "instead", label: ["替换原文", "Replace passage"] },
  { id: "reply", label: ["作为评论", "As a comment"] },
];

export interface NoteBoxAround {
  readonly calls?: NoteCalls;
  readonly ui: Screens;
  readonly me: string;
  readonly team: boolean;
  readonly agents: Live<readonly AgentRow[]>;
  now(): number;
  asker(): Pick<Asker, "terms" | "send"> | undefined;
  fileOf(path: string): Promise<FileKey>;
  wishLine(one: Going, change: (next: Wish) => void): Child;
  look(going: readonly Going[]): void;
}

export function openAskBoxOp(context: Context) {
  return async (input: Of<typeof openAskBox.input>, eye: Eye): Promise<void> => {
    if (!context.has(screens)) throw new Refusal("off", openAskBox.refuses.off);
    const ui = context.use(screens);
    const path = input.path ?? ui.note.peek()?.path ?? null;
    if (!path) throw new Refusal("missing", openAskBox.refuses.missing);
    const payload: BoxInput = { ...input, path };
    if (eye.by.agent) {
      toast(ui.here, {
        key: "mention.ask-box",
        text: ["Agent 想打开段落提问框", "Your agent wants to open the passage ask box"],
        action: { label: ["打开", "Open"], onPress: () => ui.open(askBoxDialog, payload) },
        lasting: true,
        arrives: true,
      });
      return;
    }
    await ui.open(askBoxDialog, payload);
  };
}

const agentId = ({ agent, place }: AgentRow) => JSON.stringify([agent.person, agent.agent, place?.device, place?.key]);
const missingPassage: Words = ["请选择原文，或把光标放在要提问的段落里。", "Select text or put the cursor in the paragraph to ask about."];

function pickPassage(text: string, caret: number | null, picked: ReturnType<Screens["notes"]["picked"]>, at?: string) {
  const tree = parse(text);
  if (at) {
    const target = readPlace(at as Place);
    if (!target?.first) return null;
    const found = find(tree, at as Place);
    if (found.state !== "same") return null;
    const span = spanOf(tree, found.at);
    return { text, passage: text.slice(span.from, span.to), place: at.slice(target.file.length), file: target.file };
  }
  if (picked) {
    const [span] = picked.spans;
    if (!span || picked.spans.length !== 1 || !text.slice(span.from, span.to).trim()) return null;
    const first = tree.blockAt(span.from), last = tree.blockAt(span.to - 1);
    if (!first || !last) return null;
    const spot = spotOf(first === last ? [first] : [first, last], false, span);
    return { text, passage: text.slice(span.from, span.to), place: placeOf(tree, HERE, spot), file: "" };
  }
  const block = caret === null ? null : tree.blockAt(caret) ?? (caret > 0 ? tree.blockAt(caret - 1) : null);
  if (!block) return null;
  const seat = seatOf(tree, block);
  return { text, passage: tree.source(seat), place: placeOf(tree, HERE, spotOf([seat])), file: "" };
}

export const drawAskBox = (around: NoteBoxAround): Draw => (screen, stay) => {
  const input = (screen.input as BoxInput | undefined) ?? {};
  const path = input.path ?? around.ui.note.peek()?.path ?? "";
  const current = around.ui.notes.picked(), picked = current?.path === path ? current : null;
  const caret = around.ui.notes.caret?.(path) ?? null;

  mount(screen, stay, ({ life }) => {
    const question = state("");
    const answer = state<AnswerPlace>(input.answer ?? "below");
    const selected = state<ReturnType<typeof pickPassage>>(null);
    const trouble = state<Words | null>(null);
    const busy = state(false);

    const eligible = () => around.agents.value.filter(row => row.can && (around.team || row.agent.person === around.me));
    const initial = eligible().find(row => !input.agent || row.agent.person === input.agent.person && row.agent.agent === input.agent.agent);
    const chosenId = state(initial ? agentId(initial) : "");
    const selectedAgent = () => eligible().find(row => agentId(row) === chosenId.value);
    const pickedWish = state<{ readonly of: string; readonly wish: Wish }>({ of: "", wish: noWish });
    const wishOf = (row: AgentRow): Wish => {
      const held = pickedWish.value;
      const base = held.of === agentId(row) ? held.wish : noWish;
      return row.place ? { ...base, at: { device: row.place.device, key: row.place.key } } : base;
    };
    const loaded = (text: string | null) => {
      if (life.ended) return;
      selected.value = text && path ? pickPassage(text, caret, picked, input.at) : null;
      if (!selected.peek()) trouble.value = missingPassage;
    };
    if (picked && !input.at) loaded(picked.text);
    else void around.ui.notes.text(path).then(loaded).catch(error => {
      if (!life.ended) trouble.value = error instanceof Refusal ? pair(error.says) : missingPassage;
    });

    const submit = async (press: Gesture | undefined) => {
      if (busy.peek()) return;
      const text = question.peek().trim();
      const row = selectedAgent();
      const asker = around.asker();
      const shown = selected.peek();
      if (!text || !row || !asker || !path || !shown) return;
      const remote = !!row.place && !row.place.mine;
      if (remote && !around.calls?.shared(path)) return;
      const terms = asker.terms(), how = answer.peek();
      if (!press) {
        trouble.value = pair(whyNot("unavailable"));
        return;
      }
      busy.value = true;
      trouble.value = null;
      try {
        const file = await around.fileOf(path);
        if (shown.file && shown.file !== file || await around.ui.notes.text(path) !== shown.text || selectedAgent() !== row) {
          trouble.value = pair(whyNot("changed"));
          return;
        }
        if (life.ended || screen.signal.aborted) return;
        const handle: Handle = { on: { to: "place", place: file + shown.place }, seen: null, words: shown.passage, why: "here" };
        const recipient: Recipient = { agent: { person: row.agent.person, agent: row.agent.agent }, wish: wishOf(row) };
        const from: Send = {
          key: `box:${crypto.randomUUID()}`,
          asker: around.me,
          words: text,
          names: [],
          to: [recipient],
          dropped: [],
          about: [handle],
          answer: how,
          source: null,
          at: new Date(around.now()).toISOString(),
          signal: screen.signal,
          press,
          terms,
          leave: async () => undefined,
        };
        const result = await asker.send(remote ? await around.calls!.prepare(from, file, path, shown.text) : from);
        if ("stopped" in result) {
          trouble.value = pair(whyNot(result.stopped, result));
          return;
        }
        if (remote) {
          if (!life.ended) screen.close();
          around.calls!.show(commentOf(from.key));
          return;
        }
        if (result.open.length) {
          const [first] = result.open;
          trouble.value = pair(whyNot(first!.why === "unsure" ? "unavailable" : first!.why, { says: first!.says }));
          return;
        }
        if (!life.ended) screen.close();
      } catch (error) {
        if (!life.ended) {
          trouble.value = error instanceof Refusal ? pair(error.says) : pair(refusals.private);
        }
      } finally {
        busy.value = false;
      }
    };

    return () => {
      const list = eligible();
      const current = selectedAgent();
      const wish = current ? wishOf(current) : noWish;
      const going: readonly Going[] = current
        ? [{ agent: current.agent, how: "asked", choice: { target: current.agent, wish, ask: true }, picks: [] }]
        : [];
      if (going.length) around.look(going);
      const options: readonly PickerOption[] = list.map(row => ({
        id: agentId(row),
        label: nameOf(list, row.agent),
      }));
      const blocked: Words | undefined = busy.value
        ? ["正在发送", "Sending"]
        : !current
        ? words.noAgent
        : !selected.value ? missingPassage
        : !question.value.trim()
        ? ["请写下问题", "Write a question"]
        : undefined;
      const told = blocked ?? trouble.value ?? undefined;
      const remote = current?.place && !current.place.mine;
      const privateNote = remote && around.calls?.blocked(path, current.agent);
      return [
        selected.value ? sentence(words.passage, { passage: asWritten(shortPassage(selected.value.passage)) }, "side") : null,
        h(WritingField, { label: ["问题", "Question"], value: question, first: true }),
        !remote && h(Segmented, { label: ["回答位置", "Answer place"], options: placeOptions, value: answer }),
        list.length && (!current || list.length > 1) ? h(Picker, { label: ["Agent", "Agent"], options, value: chosenId }) : null,
        !privateNote && going.length ? around.wishLine(going[0]!, next => { pickedWish.value = { of: agentId(current!), wish: next }; }) : null,
        privateNote || h(ActionRow, { label: words.askHere },
          h(Button, { tone: "main", label: words.askHere, blocked, onPress: from => submit(screen.pressed(from.event)) }),
          told ? sentence(words.why, { why: told }, "side") : null),
      ];
    };
  });
};
