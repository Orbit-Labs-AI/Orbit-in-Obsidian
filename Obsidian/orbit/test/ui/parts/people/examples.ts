import { uiWords, type Somebody } from "../../../../src/contracts/ui.ts";
import { Button, h, pair, people, popover, state } from "../../../../src/ui/index.ts";
import type { Example } from "../../../../src/ui/component.ts";

const names: readonly Somebody<string>[] = [
  { value: "mei", name: "Mei", face: { kind: "person", also: ["spring-m", "May"] } },
  { value: "lin", name: "林澈", face: { kind: "person", stands: "left" } },
  { value: "guide", name: "AlphainO", face: { kind: "agent" } },
];

function example(takes: "one" | "several", workspace: "team" | "solo"): Example {
  const solo = workspace === "solo", many = takes === "several";
  const label = solo ? { zh: "给 Agent", en: "Give to an agent" } : many ? { zh: "负责人", en: "Assignees" } : { zh: "验收人", en: "Reviewer" };
  const chosen = state<string[]>(solo ? [] : many ? ["lin", "Piper"] : ["mei"]);
  return {
    name: pair(label), shows: solo ? ["solo"] : many ? ["several", "missing"] : ["one"], press: true,
    draw: () => h(Button, { label: pair(label), onPress: popover({ title: pair(label), head: "heard", draw: close => people({
      label, takes, nobody: uiWords.nobody, people: () => names, chosen: () => chosen.value, nameOf: name => name,
      onApply: ({ add, remove }) => { chosen.value = chosen.peek().filter(id => !remove.includes(id)).concat(add); },
    }, workspace, close) }) }),
  };
}

export const examples: readonly Example[] = [example("one", "team"), example("several", "team"), example("one", "solo")];
