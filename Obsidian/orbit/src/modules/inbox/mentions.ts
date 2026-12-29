import { mentionFailure, type Listed } from "../../contracts/inbox.ts";
import type { Context, Name } from "../../kernel/index.ts";
import { asWritten, Button, derived, h, menu, pair, state, type Line, type ToolbarAction, type Words } from "../../ui/index.ts";
import type { InboxTab } from "./entries.ts";

type Round = Pick<Listed, "entry" | "round">;
export const readOnOpen = (row: Pick<Listed, "kind" | "read">): boolean => !row.read && row.kind !== "mention";

export class MentionProblems {
  readonly #issues = state(new Map<string, Words>());

  constructor(context?: Context) {
    context?.hear(mentionFailure, event => this.note(event, event.why));
  }

  #key(row: Round) { return JSON.stringify([row.entry, row.round]); }

  note(row: Round, why: Name) {
    this.#issues.value = new Map(this.#issues.peek()).set(this.#key(row), pair(why));
  }

  for(row: Round) { return this.#issues.value.get(this.#key(row)); }

  dismiss(row: Round) {
    const next = new Map(this.#issues.peek());
    next.delete(this.#key(row));
    this.#issues.value = next;
  }

  actions(row: Round): readonly ToolbarAction[] {
    return this.for(row) ? [{ id: "dismiss", icon: "x", label: ["忽略错误", "Dismiss error"], onPress: () => this.dismiss(row) }] : [];
  }
}

export function mentionView(team: boolean, issues: MentionProblems) {
  const of = state<InboxTab>("waiting"), mentions = state(false), include = state(true);
  const filter = derived(() => mentions.value ? { mentions: true, includeAll: include.value } : {});
  const empty: Words = ["没有待处理的提及", "No mentions waiting"];
  const label: Words = ["只看提及和待决事项", "Only mentions and decisions"];
  const more = (one: Listed) => issues.for(one) ?? (mentions.value && one.passage ? asWritten(one.passage) : null);
  const clear = () => { mentions.value = false; };
  const lines = (): Line[] => {
    const options: Line[] = [{ id: "inbox.mentions", label, checked: mentions.value, onPress: () => { mentions.value = !mentions.value; } }];
    if (mentions.value && team) options.push({
      id: "inbox.include-all", label: ["包含 @all", "Include @all"], checked: include.value, onPress: () => { include.value = !include.value; },
    });
    return options;
  };
  const tools = () => h(Button, { label: ["更多", "More"], icon: "more-horizontal", onPress: menu(lines) });
  const narrowed = () => mentions.value && h(Button, {
    label: !team || include.value ? label : ["提及和待决事项，不含 @all", "Mentions and decisions, excluding @all"], icon: "x", onPress: clear,
  });
  return { of, mentions, filter, more, empty, lines, tools, narrowed };
}
