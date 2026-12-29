import { createElement, type VNode } from "preact";
import { component, type Child } from "../../component.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";

/** What stands in a place: a control, a mark, or words that are read in the language of the sentence. */
export type Place = Child | Words;
const HAN = /\p{Script=Han}/u;
const isWords = (place: Place): place is Words => Array.isArray(place) && place.length === 2 && place.every(part => typeof part === "string");

export const SentencePattern = component({
  id: "sentence-pattern",
  name: ["句式", "Sentence pattern"],
  purpose: ["一句完整的话，每种语言各写一遍，值放在留好的位置上；从不用碎片拼句子。", "One whole sentence, written once in each language, with places for its values. No sentence is glued together from pieces."],
  props: {
    text: s.words(),
    places: s.own<Readonly<Record<string, Place>>>(),
    size: s.preset(s.choice("text", "side", "lead"), "text"),
  },
  words: {},
  role: "paragraph",
  keys: [],
  states: { rest: ["句子里有几个可改词", "A sentence with editable words"], side: ["边上的小字", "Beside the text, smaller"], lead: ["一页的主句，字号更大", "The sentence of a page, larger"] },
}, ui => ({ text, places, size }) => createElement("p", ui.at(undefined, { size }), ui.say(text).split(/(\{\w+\})/).map((part, index, parts) => {
  const name = /^\{(\w+)\}$/.exec(part)?.[1];
  if (!name) return part;
  if (!(name in places)) throw new Error(`No value for ${part} in "${ui.say(text)}"`);
  const place = places[name], said = isWords(place) ? ui.say(place) : null, apart = (beside: string, edge: string | undefined) => HAN.test(beside) && !(edge && HAN.test(edge));
  return createElement("span", { ...ui.at("place", { after: apart(parts[index - 1]!.slice(-1), said?.[0]), before: apart(parts[index + 1]!.slice(0, 1), said?.at(-1)) }), key: name }, said ?? place);
})));

type Places<T extends string> = T extends `${string}{${infer Name}}${infer Rest}` ? Name | Places<Rest> : never;
type Alike<T extends Words> = [Places<T[0]>] extends [Places<T[1]>] ? [Places<T[1]>] extends [Places<T[0]>] ? unknown : "a place of the English sentence is missing in the Chinese one" : "a place of the Chinese sentence is missing in the English one";

/** `sentence(["{who}负责。", "{who} is the assignee."], { who: … })`: a place without a value, or one that only one language has, does not compile. */
export const sentence = <const T extends Words>(text: T & Alike<T>, places: { readonly [Name in Places<T[0]>]: Place }, size?: "text" | "side" | "lead"): VNode =>
  createElement(SentencePattern, { text, places: places as Readonly<Record<string, Place>>, size }) as VNode;
