import { whyNot } from "../../contracts/agent.ts";
import type { TurnKey } from "../../contracts/alphaino.ts";
import { evidence } from "../../contracts/delivery.ts";
import { openItem } from "../../contracts/detail.ts";
import { noWish, sameAddress, type Asker, type Recipient, type Send } from "../../contracts/mention.ts";
import { createMessage, messageOf } from "../../contracts/message.ts";
import { Refusal, type Gesture, type Stay } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { holdsSecret } from "../../shared/secret.ts";
import { ActionRow, Button, fill, h, sentence, state, type Child, type Live, type Words } from "../../ui/index.ts";
import { nameOf, type AgentRow } from "./list.ts";
import { nowhere, read, type Names } from "./names.ts";
import { words } from "./words.ts";

export interface ChatCalls {
  readonly agents: Live<readonly AgentRow[]>;
  readonly names: Live<Names>;
  enabled(): boolean;
}

const messageFor = (turn: TurnKey, stay: Stay) => messageOf(turn, { person: stay.me }, false);

export function askByMessage(
  stay: Stay, asker: Pick<Asker, "send">, turn: TurnKey,
  draft: Pick<Send, "words" | "to" | "dropped" | "signal" | "press" | "terms" | "at">,
  write?: () => Promise<unknown>,
): ReturnType<Asker["send"]> {
  if (stay.workspace.kind !== "team" || !draft.press || holdsSecret(draft.words)) return Promise.resolve({ stopped: "not-shared" });
  const source = messageFor(turn, stay);
  return asker.send({
    ...draft, key: turn, source, asker: stay.me, names: [], answer: "reply", publish: { as: write ? "message" : "proposal" },
    about: [{ on: { to: "item", item: source }, why: "here", seen: null, words: null }],
    async leave() {
      await stay.call(createMessage, {
        text: draft.words, sending: turn, to: draft.to.map(({ agent: { person, agent } }) => ({ to: "agent" as const, person, agent })),
      });
      await write?.();
    },
  });
}

function proposalOf(answer: string, chat: ChatCalls): { question: string; to: Recipient } | undefined {
  const tree = parse(answer);
  const proposals = read(tree, chat.names.peek(), nowhere).names.filter(({ target, quoted, from, block }) =>
    target.to === "agent" && !quoted && block.kind === "paragraph" && tree.locate(block).own.from === from && answer.startsWith("@{", from));
  const [first] = proposals;
  if (!first || proposals.length !== 1 || first.target.to !== "agent" || !answer.slice(first.from + 2, first.to).includes("@")) return;
  const target = first.target;
  const matches = chat.agents.peek().filter(row => row.can && row.place && !row.place.mine && sameAddress(row.agent, target));
  const place = matches.length === 1 && matches[0]!.place;
  if (!place) return;
  const question = answer.slice(first.to, tree.locate(first.block).own.to).trim();
  if (!question || /[\r\n]/.test(question)) return;
  return { question, to: { agent: target, wish: { ...noWish, at: { key: place.key, device: place.device } } } };
}

export function underTurn(stay: Stay, asker: Asker, turn: TurnKey, answer: string | undefined, chat: ChatCalls, via: {
  now(): number; pressed(event: Event): Gesture | undefined;
}) {
  if (!chat.enabled()) return;
  const proposal = answer && proposalOf(answer, chat);
  const source = messageFor(turn, stay), line = state<Words | null>(null), failure = state<Words | null>(null);
  const close = new AbortController(), signal = AbortSignal.any([close.signal, stay.signal]);
  const end = stay.live(evidence, { where: ({ letter }) => letter.route.message === source }, rows => {
    const sent = rows.filter(({ letter }) => letter.state === "sent");
    const agents = sent.map(({ letter }) => nameOf(chat.agents.peek(), letter.route.to));
    const answered = sent.every(({ letter }) => rows.some(row => row.letter.route.request === letter.route.request && row.letter.state === "answered"));
    line.value = sent.length ? fill(answered ? words.answered : words.askedByMessage, {
      agent: [agents.map(([zh]) => zh).join("、"), agents.map(([, en]) => en).join(", ")],
    }) : null;
  });
  const review = async ({ event }: { event: Event }) => {
    const press = via.pressed(event);
    if (!press || !proposal) return;
    failure.value = null;
    try {
      const result = await askByMessage(stay, asker, turn, {
        words: proposal.question, to: [proposal.to], dropped: [], press, terms: asker.terms(), at: new Date(via.now()).toISOString(), signal,
      });
      if ("stopped" in result && result.stopped !== "no" && result.stopped !== "sent") {
        const reason = whyNot(result.stopped, result);
        failure.value = [reason.zh, reason.en];
      }
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      failure.value = [error.says.zh, error.says.en];
    }
  };
  return {
    source,
    stop() { close.abort(); end(); },
    draw(): Child {
      if (line.value) return h(ActionRow, { label: line.value }, sentence(words.why, { why: line.value }, "side"),
        h(Button, { label: words.open, onPress: ({ event }) => stay.call(openItem, { item: source }, { press: via.pressed(event) }) }));
      return proposal ? h(ActionRow, { label: words.review }, h(Button, { label: words.review, onPress: review }),
        failure.value && sentence(words.why, { why: failure.value }, "side")) : null;
    },
  };
}
