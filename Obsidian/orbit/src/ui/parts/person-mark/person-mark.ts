import { createElement } from "preact";
import { component } from "../../component.ts";
import { s } from "../../schema.ts";
import { agentLabel } from "../../../shared/author.ts";

export const PersonMark = component({
  id: "person-mark",
  name: ["身份标记", "Person mark"],
  purpose: ["谁写的、谁负责：人是名字和首字，我是填满的，Agent 是一颗在轨道上的星体，从不会被当成人。", "Who wrote it or does it: a person is a name with an initial, I am the filled one, an agent is a body on its orbit and is never taken for a person."],
  props: {
    /** The name that the person or the agent shows. */
    name: s.text(),
    kind: s.preset(s.choice("person", "me", "agent"), "person"),
    /** On whose behalf an agent works, when it isn't mine. */
    behalf: s.optional(s.text()),
    model: s.optional(s.text()),
    /** In a sentence the name is enough; where names stand below each other, the seal leads the eye. An agent always has its sign. */
    seal: s.preset(s.flag(), false),
    /** The colour of the seal, in degrees: the same person has the same one everywhere. The name says who it is, never the colour alone. */
    hue: s.optional(s.number({ min: 0 })),
    left: s.preset(s.flag(), false),
    words: s.preset(s.choice("shown", "none", "hidden"), "shown"),
  },
  words: { left: ["已离开", "left the team"] },
  role: "text",
  keys: [],
  states: {
    rest: ["句子里的名字", "A name in a sentence"],
    seal: ["名字前有首字", "With its seal"],
    alone: ["只有首字，名字仍会读出", "The seal alone; the name is still read aloud"],
    hue: ["每个人有自己的颜色", "Each person in a colour of his own"],
    me: ["我自己", "Myself"],
    agent: ["我的 Agent，和别人的", "My agent, and somebody else’s"],
    left: ["已离开团队的人", "Somebody who has left the team"],
  },
}, ui => ({ name, kind, behalf, model, seal, hue, left, words }) => {
  const agent = kind === "agent", bare = words === "none", hidden = words === "hidden", said = agent && behalf ? ui.say(agentLabel([behalf, behalf], [name, name])) : name;
  const initial = !agent && (seal || bare) ? [...name][0] : undefined;
  const edge = bare || hidden || initial === said ? { style: { marginInlineEnd: "0" } } : {};
  return createElement("span", ui.at(undefined, { kind, left }),
    agent ? createElement("svg", { class: "orbit orbit-person-mark-orbit", viewBox: "0 0 20 20", "aria-hidden": "true", ...edge }, createElement("circle", { cx: 10, cy: 10, r: 3.2 }), createElement("ellipse", { cx: 10, cy: 10, rx: 8.6, ry: 4.6, transform: "rotate(-32 10 10)" }))
      : initial && createElement("i", { ...ui.at("seal", { hue: hue !== undefined }), "aria-hidden": "true", style: { ...edge.style, ...hue !== undefined && { "--orbit-person-hue": String(hue) } } }, initial),
    !bare && createElement("span", ui.at("name", { unseen: hidden || initial === said }), said),
    !bare && (model || left) && createElement("span", ui.at("more", { unseen: hidden }), " ", left ? ui.say("left") : model));
});
