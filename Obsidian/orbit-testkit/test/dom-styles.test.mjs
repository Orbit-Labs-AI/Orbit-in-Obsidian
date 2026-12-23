import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createDom } from "../dom.mjs";
import { inside } from "../dom/nodes.mjs";
import { createRandom, defaultSeed } from "../random.mjs";

const RULES = [
  { selector: ".a", name: "padding-left", value: "4px" },
  { selector: ".a > .b", name: "padding-right", value: "5px" },
  { selector: ".a > .b", name: "width", value: "70%" },
  { selector: ":not(.a)[data-on]", name: "padding-top", value: "6px" },
  { selector: ".a:hover .c", name: "padding-bottom", value: "7px" },
  { selector: ".a:has(> .c)", name: "margin-top", value: "8px" },
  { selector: ".a ~ .a", name: "margin-bottom", value: "9px" },
  { selector: ".b + .c", name: "margin-left", value: "10px" },
  { selector: ".b:first-child", name: "margin-right", value: "11px" },
  { selector: ".b:nth-child(2n)", name: "min-height", value: "12px" },
  { selector: ".c:empty", name: "max-width", value: "313px" },
  { selector: ".b:focus-within .c", name: "border-top-width", value: "14px" },
  { selector: ".c:not(:last-child)", name: "border-left-width", value: "15px" },
  { selector: "div[style]", name: "border-right-width", value: "16px" },
  { selector: "fieldset button:disabled", name: "border-bottom-width", value: "17px" },
  { selector: ":is(.a, .b) .c:focus", name: "order", value: "18" },
  { selector: "button:not(:hover)", name: "z-index", value: "19" },
  { selector: ".a .b", name: "flex-grow", value: "20", narrow: true },
];
const NESTED = ".a { & > .b { padding-right: 5px; width: 70%; } padding-left: 4px; }";
const textOf = ({ selector, name, value, narrow }) => (narrow ? "@media (max-width: 500px) { " + textOf({ selector, name, value }) + " }" : selector + " { " + name + ": " + value + "; }");
const sheetOf = rules => [NESTED, ...rules.slice(3).map(textOf)].join("\n");
const MARKS = ["data-on", "disabled", "hidden"];
const MORE = [...RULES, { selector: ".a .a", name: "opacity", value: "0.5" }];

const elementsOf = dom => [...dom.document.body.querySelectorAll("*")];
const tagOf = element => element.outerHTML.split(">")[0] + ">";
const boxesOf = dom => elementsOf(dom).map(element => {
  const { left, top, width, height } = dom.layoutOf(element);
  return [tagOf(element), left, top, width, height].join(" ");
});

function pageOf(rules, width) {
  const dom = createDom();
  dom.document.head.appendChild(Object.assign(dom.document.createElement("style"), { textContent: sheetOf(rules) }));
  dom.resize({ width, height: 600 });
  return dom;
}

function drawnAfresh(dom, rules, width) {
  const fresh = pageOf(rules, width);
  for (const { name, value } of dom.document.body.attributes) fresh.document.body.setAttribute(name, value);
  fresh.document.body.innerHTML = dom.document.body.innerHTML;
  const [old, now] = [elementsOf(dom), elementsOf(fresh)];
  for (const state of ["focused", "hovered"]) inside(fresh.document)[state] = now[old.indexOf(inside(dom.document)[state])] ?? null;
  return fresh;
}

const misapplied = (dom, rules, width) => elementsOf(dom).flatMap(element => rules
  .filter(({ selector, name, value, narrow }) => (dom.styleOf(element, name) === value) !== (element.matches(selector) && (!narrow || width <= 500)))
  .map(({ selector }) => selector + " on " + tagOf(element)));

describe("what the layout remembers between two changes", () => {
  const seed = defaultSeed();
  for (let trial = 0; trial < 8; trial += 1) {
    it("never shows: each rule applies where its selector matches, and the boxes are those of a page drawn afresh, with seed " + (seed + trial), () => {
      const random = createRandom(seed + trial);
      let [rules, width] = [RULES, 800];
      const dom = pageOf(rules, width);
      const { body } = dom.document;
      const any = () => random.pick([body, ...elementsOf(dom)]);
      const made = () => Object.assign(dom.document.createElement(random.pick(["div", "div", "button", "fieldset"])), { className: random.pick(["a", "b", "c", "a b", "b c", ""]) });
      const changes = {
        add: () => any().appendChild(made()),
        "add first": () => any().prepend(made()),
        remove: () => { if (elementsOf(dom).length > 3) random.pick(elementsOf(dom)).remove(); },
        move: () => { const [node, parent] = [any(), any()]; if (node !== body && !node.contains(parent)) parent.appendChild(node); },
        class: () => any().classList.toggle(random.pick(["a", "b", "c"])),
        mark: () => any().setAttribute(random.pick(MARKS), ""),
        unmark: () => { const marked = elementsOf(dom).filter(element => MARKS.some(name => element.hasAttribute(name))); for (const name of MARKS) if (marked.length) random.pick(marked).removeAttribute(name); },
        text: () => { const node = any(); if (!node.childElementCount) node.textContent = random.pick(["", "one", "one two three four five six seven"]); },
        style: () => { any().style.cssText = random.pick(["", "height: 17px", "display: flex"]); },
        focus: () => { inside(dom.document).focused = random.pick(elementsOf(dom)); body.toggleAttribute("data-looked"); },
        hover: () => { inside(dom.document).hovered = random.pick(elementsOf(dom)); body.toggleAttribute("data-looked"); },
        resize: () => dom.resize({ width: width = random.pick([400, 800]), height: 600 }),
        sheet: () => { rules = random.pick([RULES, MORE]); dom.document.head.querySelector("style").textContent = sheetOf(rules); },
      };
      for (let index = 0; index < 8; index += 1) changes.add();
      const story = [];
      for (let step = 0; step < 40; step += 1) {
        story.push(random.pick(Object.keys(changes)));
        changes[story.at(-1)]();
        assert.deepEqual(misapplied(dom, rules, width), [], "after " + story.join(", "));
        if (step % 4 === 3) assert.deepEqual(boxesOf(dom), boxesOf(drawnAfresh(dom, rules, width)), "after " + story.join(", "));
      }
    });
  }
});
