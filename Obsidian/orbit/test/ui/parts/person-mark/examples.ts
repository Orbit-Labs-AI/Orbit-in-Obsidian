import { createElement } from "preact";
import type { Child, Example } from "../../../../src/ui/component.ts";
import { sentence } from "../../../../src/ui/parts/sentence-pattern/sentence-pattern.ts";
import { PersonMark } from "../../../../src/ui/parts/person-mark/person-mark.ts";

const line = (...kids: Child[]) => createElement("div", { class: "orbit", style: { display: "flex", flexWrap: "wrap", gap: "6px 22px" } }, kids);

export const examples: readonly Example[] = [
  { name: ["在句子里", "In a sentence"], shows: ["rest"], draw: () => sentence(["{who}负责，{agent}参与。", "{who} is the assignee, {agent} takes part."], { who: createElement(PersonMark, { name: "周牧远" }), agent: createElement(PersonMark, { name: "AlphainO", kind: "agent" }) }) },
  { name: ["评论上方", "Above a comment"], shows: ["seal", "me"], draw: () => line(createElement(PersonMark, { name: "沈以宁", seal: true }), createElement(PersonMark, { name: "Marta Okafor", seal: true }), createElement(PersonMark, { name: "林澈", kind: "me", seal: true })) },
  { name: ["成员名单里", "In the list of members"], shows: ["hue"], draw: () => line(createElement(PersonMark, { name: "沈以宁", seal: true, hue: 212 }), createElement(PersonMark, { name: "Marta Okafor", seal: true, hue: 28 }), createElement(PersonMark, { name: "周牧远", seal: true, hue: 140 })) },
  { name: ["Agent 写的", "Written by an agent"], shows: ["agent"], draw: () => line(createElement(PersonMark, { name: "AlphainO", kind: "agent", model: "Claude Opus" }), createElement(PersonMark, { name: "AlphainO", kind: "agent", behalf: "沈以宁" })) },
  { name: ["标题栏里", "In a title bar"], shows: ["alone"], draw: () => line(createElement(PersonMark, { name: "沈以宁", seal: true, words: "hidden" }), createElement(PersonMark, { name: "AlphainO", kind: "agent", words: "hidden" })) },
  { name: ["已离开的成员", "A former member"], shows: ["left"], draw: () => line(createElement(PersonMark, { name: "顾南", seal: true, left: true })) },
];
