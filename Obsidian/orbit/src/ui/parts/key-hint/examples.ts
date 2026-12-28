import { createElement } from "preact";
import type { Example } from "../../component.ts";
import { sentence } from "../sentence-pattern/sentence-pattern.ts";
import { KeyHint } from "./key-hint.ts";

export const examples: readonly Example[] = [
  { name: ["写完就发出去", "Written, then sent"], shows: ["rest"], draw: () => sentence(["{send} 发送，{close} 收起；没有写完的会留着。", "{send} sends it, {close} closes it; what is not finished stays."], { send: createElement(KeyHint, { keys: "Mod+Enter" }), close: createElement(KeyHint, { keys: "Escape" }) }, "side") },
];
