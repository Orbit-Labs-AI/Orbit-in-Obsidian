import { openItem, sends } from "../../../contracts/detail.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../../contracts/identity.ts";
import type { StateAction } from "../../../contracts/logs.ts";
import {
  Refusal, undo, type ActId, type Context, type Draw, type Given, type Item, type Json, type Key, type ModuleState, type Operation, type Screen, type Stay,
} from "../../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../../shared/author.ts";
import { fill, pair, screens, state, toast, type From, type Surface, type Words } from "../../../ui/index.ts";

const words = {
  failed: ["没有完成：{why}", "That did not work: {why}"],
  unexpected: ["请再试一次。", "Try again."],
  undone: ["已撤销：{title}", "Undone: {title}"],
  partly: ["仅撤销了一部分。其余内容之后已被修改，因此保留原样。", "Partially undone. The remaining items have changed since and were left as they are."],
} as const satisfies Record<string, Words>;
const changedSince = { zh: "之后已被修改，因此未撤销。", en: "It has been changed since, so nothing was undone." };
const notHere = { zh: "这项操作当前无法执行。", en: "That action cannot be performed right now." };

export const why = (error: unknown): Words => fill(words.failed, { why: error instanceof Refusal ? pair(error.says) : words.unexpected });

export type Here = ReturnType<typeof hereOf>;

/** What both views share: who somebody is, how a step is done, and what is said when it fails. */
export function hereOf(context: Context, screen: Screen, stay: Stay, surface: Surface) {
  const problem = state<Words | null>(null), send = sends(stay, screen.pressed), parts = surface.modules<ModuleState>();
  const known = surface.items<Item<Record<string, never>, IdentityReads>>(identityReads), identity = state<IdentityReads | undefined>(undefined), turn = state(0);
  surface.life.effect(() => {
    const first = known.value[0];
    identity.value = first?.code;
    if (first && !first.code) void first.load().then(code => { if (!surface.life.ended) identity.value = code; }, () => {});
  });
  stay.on(identityChanged, () => { turn.value++; });

  const tried = async (work: () => unknown): Promise<void> => {
    problem.value = null;
    try { await work(); } catch (error) { if (!surface.life.ended) problem.value = why(error); }
  };
  const attempt = (work: (from: From) => unknown) => (from: From) => tried(() => work(from));
  const operation = (id: string): Operation => {
    const found = parts.peek().flatMap(({ of }) => Object.values(of.operations ?? {})).find(one => one.id === id);
    if (!found) throw new Refusal("unknown", notHere);
    return found;
  };
  const view = (id: string) => {
    const found = parts.peek().flatMap(({ of }) => of.gives ?? []).find(one => one.id === id && "kind" in one);
    if (!found) throw new Refusal("unknown", notHere);
    return found as Given<Draw, "view" | "dialog">;
  };
  const open = (item: Key) => stay.call(openItem, { item });
  const steps: Readonly<Record<StateAction["kind"], (action: StateAction, event: unknown) => unknown>> = {
    "call": ({ target, input }, event) => send({ by: operation(target), input: input ?? {} }, event),
    "open-item": ({ target }) => open(target as Key),
    "open-view": ({ target, input }) => context.use(screens).open(view(target), input as Json),
    "retry-module": ({ target }) => context.use(screens).again(target),
  };

  return {
    context, stay, surface, problem, send, tried, attempt, open,
    zh: () => surface.ground.host.language.value === "zh",
    named: (id: string): Words | null => {
      const found = parts.value.flatMap(({ of }) => Object.values(of.operations ?? {})).find(one => one.id === id);
      return found?.name ? pair(found.name) : null;
    },
    who({ person, agent }: { readonly person: string; readonly agent: string | null }): Words {
      void turn.value;
      return authorLabel(nameAuthor({ person, ...agent && { agent } }, {
        me: stay.me, workspace: stay.workspace.kind, device: context.device, identity: identity.value, nameOf: id => stay.nameOf(id),
      }));
    },
    take: (action: StateAction) => attempt(({ event }) => steps[action.kind](action, event)),
    undoing: (act: ActId, title: Words, then: () => void) => attempt(async ({ event }) => {
      const { undone, kept } = (await send({ by: undo, input: { act } }, event)).out;
      then();
      if (!undone) throw new Refusal("changed-since", changedSince);
      toast(surface.ground, kept.length ? { key: `logs.undo:${act}`, text: words.partly, tone: "warn" } : { key: `logs.undo:${act}`, text: fill(words.undone, { title }) });
    }),
  };
}
