import type { Act, BlockFrame, VotePart } from "../../../contracts/component.ts";
import { now, say, sentence as joinSentences } from "../../../shared/block/say.ts";
import { ActionRow, Answers, Button, counted, h, Native, state, type Answer, type Child, type From, type Life, type Words } from "../../../ui/index.ts";
import type { OutcomeHandler } from "./button.ts";

const pair = (text: string): Words => [text, text];
export interface VoteSlot {
  readonly busy: ReturnType<typeof state<boolean>>;
  frame: BlockFrame;
  actor: string;
  revision: VotePart["revision"];
  chosen: string;
  readonly observers: Set<(slot: VoteSlot) => void>;
}

function slotOf(
  slots: Map<string, VoteSlot>,
  placeKey: string,
  frame: BlockFrame,
  actor: string,
  revision: VotePart["revision"],
  chosen: string,
): VoteSlot {
  let slot = slots.get(placeKey);
  if (!slot) {
    slot = { busy: state(false), frame, actor, revision, chosen, observers: new Set() };
    slots.set(placeKey, slot);
  } else {
    slot.frame = frame;
    slot.actor = actor;
    slot.revision = revision;
    slot.chosen = chosen;
    for (const observe of [...slot.observers]) observe(slot);
  }
  return slot;
}

export function drawVote(
  part: VotePart,
  frame: BlockFrame,
  placeKey: string,
  onOutcome?: OutcomeHandler,
  slots = new Map<string, VoteSlot>(),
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

  const chosen = part.options.filter(opt => opt.mine).map(opt => opt.id);
  const chosenKey = [...chosen].sort().join(",");
  const slot = slotOf(slots, placeKey, frame, here.me, part.revision, chosenKey);
  const { busy } = slot;
  const runAct = async (act: Act, event: Event, expectedChosen: string, undoAct?: Act) => {
    if (busy.peek()) return;
    const ready = frame.ready(act);
    if (ready.blocked) {
      onOutcome?.(ready.blocked);
      return;
    }
    const actor = here.me;
    const beforeRevision = part.revision;
    let expectedRevision: VotePart["revision"] = undefined;
    let invalidated = false;
    let used = false;
    const observe = undoAct
      ? (current: VoteSlot) => {
        if (current.actor !== actor) {
          invalidated = true;
          slot.observers.delete(observe!);
          return;
        }
        if (beforeRevision !== undefined) {
          if (current.revision === beforeRevision) return;
          if (expectedRevision === undefined) {
            if (current.chosen === expectedChosen && current.revision) {
              expectedRevision = current.revision;
            } else {
              invalidated = true;
              slot.observers.delete(observe!);
            }
            return;
          }
          if (current.revision !== expectedRevision || current.chosen !== expectedChosen) {
            invalidated = true;
            slot.observers.delete(observe!);
          }
        } else if (current.chosen !== expectedChosen) {
          invalidated = true;
          slot.observers.delete(observe!);
        }
      }
      : null;
    if (observe) slot.observers.add(observe);
    busy.value = true;
    try {
      const outcome = await frame.run(ready, event);
      if (!outcome.done && observe) slot.observers.delete(observe);
      const undoHandler = outcome.done
        ? (undoAct
          ? async (undoEvent: unknown) => {
            const current = slot.frame;
            const stale = () => ({
              done: false as const,
              why: "stale" as const,
              says: say(current.here, "It has been changed since, so nothing was undone.", "之后又有修改，所以未撤销。"),
            });
            if (used || invalidated || slot.actor !== actor || current.here.me !== actor) {
              invalidated = true;
              if (observe) slot.observers.delete(observe);
              return stale();
            }
            if (beforeRevision !== undefined) {
              if (expectedRevision === undefined || slot.revision !== expectedRevision || slot.chosen !== expectedChosen) {
                invalidated = true;
                if (observe) slot.observers.delete(observe);
                return stale();
              }
            } else if (slot.chosen !== expectedChosen) {
              invalidated = true;
              if (observe) slot.observers.delete(observe);
              return stale();
            }
            used = true;
            if (observe) slot.observers.delete(observe);
            const nextAct: Act = expectedRevision ? { ...undoAct, expect: expectedRevision } : undoAct;
            return current.run(current.ready(nextAct), undoEvent as Event);
          }
          : outcome.undo)
        : undefined;
      onOutcome?.(outcome.says, undoHandler);
    } catch (error) {
      if (observe) slot.observers.delete(observe);
      throw error;
    } finally {
      busy.value = false;
    }
  };

  const optionActs = new Map<string, { readonly act: Act; readonly expected: string; readonly undo?: Act }>();
  for (const opt of part.options) {
    if (opt.act && !frame.ready(opt.act).blocked) {
      const expected = part.several
        ? [...(opt.mine ? chosen.filter(id => id !== opt.id) : [...chosen, opt.id])].sort().join(",")
        : (opt.mine ? "" : opt.id);
      optionActs.set(opt.id, { act: opt.act, expected, ...(opt.undo ? { undo: opt.undo } : {}) });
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
        if (picked) void runAct(picked.act, event, picked.expected, picked.undo);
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
        onPress: async (from: From) => { await runAct(withdrawAct, from.event, "", withdrawUndo); },
      }));
    }
  }
  const actionsNode = actions.length
    ? h(ActionRow, { key: `vote-actions:${placeKey}`, label: pair(say(here, "Decision actions", "决策操作")) }, actions)
    : null;

  return [headNode, answersNode, factsNode, actionsNode];
}
