import type { Act, BlockFrame, VotePart } from "../../../contracts/component.ts";
import { now, say, sentence as joinSentences } from "../../../shared/block/say.ts";
import { ActionRow, Answers, Button, counted, h, Native, state, type Answer, type Child, type From, type Life, type Words } from "../../../ui/index.ts";
import type { OutcomeHandler } from "./button.ts";

const pair = (text: string): Words => [text, text];
interface VoteSlot {
  readonly busy: ReturnType<typeof state<boolean>>;
  frame: BlockFrame;
  revision: VotePart["revision"];
}
const slots = new Map<string, VoteSlot>();

function slotOf(placeKey: string, frame: BlockFrame, revision: VotePart["revision"]): VoteSlot {
  let slot = slots.get(placeKey);
  if (!slot) {
    slot = { busy: state(false), frame, revision };
    slots.set(placeKey, slot);
    if (slots.size > 500) {
      const oldest = slots.keys().next().value;
      if (oldest !== undefined) slots.delete(oldest);
    }
  } else {
    slot.frame = frame;
    slot.revision = revision;
  }
  return slot;
}

export function drawVote(
  part: VotePart,
  frame: BlockFrame,
  placeKey: string,
  onOutcome?: OutcomeHandler,
): Child {
  const { here } = frame;
  const stateText = now(part.state.text);

  if (part.archivedNote || here.archived) {
    return h(Native, {
      key: `vote-archived:${placeKey}:${part.question}:${stateText}`,
      mount(root: HTMLElement) {
        const doc = root.ownerDocument;
        const card = doc.createElement("div");
        card.className = "orbit orbit-block-vote";
        card.dataset["state"] = "archived";
        card.dataset["archivedNote"] = "true";
        const head = doc.createElement("div");
        head.className = "orbit orbit-block-vote-head";
        const q = doc.createElement("p");
        q.className = "orbit orbit-block-vote-question";
        q.textContent = part.question;
        const badge = doc.createElement("span");
        badge.className = "orbit orbit-block-vote-state";
        badge.dataset["state"] = "archived";
        badge.textContent = stateText;
        head.append(q, badge);
        card.append(head);
        root.replaceChildren(card);
      },
    });
  }

  const slot = slotOf(placeKey, frame, part.revision);
  const { busy } = slot;
  const runAct = async (act: Act, event: Event, undoAct?: Act) => {
    if (busy.peek()) return;
    const ready = frame.ready(act);
    if (ready.blocked) {
      onOutcome?.(ready.blocked);
      return;
    }
    busy.value = true;
    try {
      const outcome = await frame.run(ready, event);
      const undoHandler = outcome.done
        ? (undoAct
          ? (undoEvent: unknown) => {
            const current = slot.frame;
            const nextAct: Act = slot.revision ? { ...undoAct, expect: slot.revision } : undoAct;
            return current.run(current.ready(nextAct), undoEvent as Event);
          }
          : outcome.undo)
        : undefined;
      onOutcome?.(outcome.says, undoHandler);
    } finally {
      busy.value = false;
    }
  };

  const optionActs = new Map<string, { readonly act: Act; readonly undo?: Act }>();
  for (const opt of part.options) {
    if (opt.act && !frame.ready(opt.act).blocked) {
      optionActs.set(opt.id, { act: opt.act, ...(opt.undo ? { undo: opt.undo } : {}) });
    }
  }
  const canPick = optionActs.size > 0 && !busy.value;
  const totalBallots = part.ballotCount ?? 0;

  const answers: Answer[] = part.options.map(opt => ({
    id: opt.id,
    words: pair(opt.text),
    ...(part.tallyShown ? {
      tally: {
        count: counted(opt.votes, "票", "vote", "votes"),
        share: totalBallots > 0 ? opt.votes / totalBallots : 0,
        names: (opt.voters ?? []).map(pair),
      },
    } : {}),
    ...(opt.out ? { out: true } : {}),
    ...(opt.won ? { won: true } : {}),
  }));

  const chosen = part.options.filter(opt => opt.mine).map(opt => opt.id);
  const headNode = h(Native, {
    key: `vote-head:${placeKey}:${part.question}:${part.state.id}:${stateText}`,
    mount(root: HTMLElement, life: Life) {
      const doc = root.ownerDocument;
      const container = root.closest<HTMLElement>(".orbit-root");
      if (container) {
        container.classList.add("orbit-block-vote");
        container.dataset["state"] = part.state.id;
        life.own(() => {
          container.classList.remove("orbit-block-vote");
          delete container.dataset["state"];
        });
      }
      const head = doc.createElement("div");
      head.className = "orbit orbit-block-vote-head";
      const q = doc.createElement("p");
      q.className = "orbit orbit-block-vote-question";
      q.textContent = part.question;
      head.append(q);
      if (stateText) {
        const badge = doc.createElement("span");
        badge.className = "orbit orbit-block-vote-state";
        badge.dataset["state"] = part.state.id;
        badge.textContent = stateText;
        head.append(badge);
      }
      root.replaceChildren(head);
    },
  });

  const answersNode = answers.length ? h(Answers, {
    key: `vote-answers:${placeKey}:${part.several ? 1 : 0}`,
    label: pair(part.question),
    answers,
    chosen,
    several: Boolean(part.several),
    ...(canPick ? {
      onPick: (id: string, event: Event) => {
        const picked = optionActs.get(id);
        if (picked) void runAct(picked.act, event, picked.undo);
      },
    } : {}),
  }) : null;

  const factsText = part.facts.length ? joinSentences(part.facts.map(now), here) : "";
  const factsNode = factsText ? h(Native, {
    key: `vote-facts:${placeKey}:${factsText}`,
    mount(root: HTMLElement) {
      const p = root.ownerDocument.createElement("p");
      p.className = "orbit orbit-block-vote-facts";
      p.textContent = factsText;
      root.replaceChildren(p);
    },
  }) : null;

  const actions: Child[] = [];
  if (part.open) {
    const openAct = part.open.act;
    actions.push(h(Button, {
      key: "open",
      tone: part.open.first ? "main" : "quiet",
      label: pair(part.open.label),
      onPress: (from: From) => { frame.go(openAct, from.event); },
    }));
  }
  if (part.withdraw) {
    const readyWithdraw = frame.ready(part.withdraw);
    if (!readyWithdraw.blocked) {
      const withdrawAct = part.withdraw;
      const withdrawUndo = part.withdrawUndo;
      actions.push(h(Button, {
        key: "withdraw",
        tone: "quiet",
        label: ["撤回选票", "Withdraw vote"],
        onPress: async (from: From) => { await runAct(withdrawAct, from.event, withdrawUndo); },
      }));
    }
  }
  const actionsNode = actions.length
    ? h(ActionRow, { key: `vote-actions:${placeKey}`, label: pair(say(here, "Decision actions", "决策操作")) }, actions)
    : null;

  return [headNode, answersNode, factsNode, actionsNode];
}
