import { limits, type Change, type FromStep, type Step } from "../../contracts/tool.ts";
import { Refusal, type Json } from "../../kernel/index.ts";

type Earlier = Pick<Step, "state" | "out">;
type Resolved = { readonly is: "ready"; readonly input: Json } | { readonly is: "waits" | "left-out" };
type Resolve = (earlier: readonly Earlier[]) => Resolved;

const invalid = (): never => { throw new Refusal("invalid", {
  zh: "请引用前面一项修改实际返回的字段，并检查替换后的输入长度。",
  en: "Use a field returned by an earlier change and check the size of the resulting input.",
}); };
const encoder = new TextEncoder();
const size = (text: string) => encoder.encode(text).byteLength;
const reference = (value: unknown): value is FromStep => typeof value === "object" && value !== null && Object.hasOwn(value, "$step");

export function inputsFor(changes: readonly Change[]): readonly Resolve[] {
  return changes.map(({ input }, index) => {
    const source = JSON.stringify(input, (_, value: unknown) => {
      if (reference(value) && (Object.keys(value).length !== 2 || !Object.hasOwn(value, "get") || !Number.isInteger(value.$step)
        || value.$step < 1 || value.$step > index || typeof value.get !== "string" || !value.get)) invalid();
      return value;
    });
    const bytes = size(source);
    if (bytes > limits.input) invalid();
    return earlier => {
      let waits = false, omitted = false, total = bytes;
      const resolved: Json = JSON.parse(source, (_, value: unknown) => {
        if (!reference(value)) return value;
        const step = earlier[value.$step - 1] ?? invalid();
        if (step.state !== "done") {
          if (step.state === "next" || step.state === "doing") waits = true;
          else omitted = true;
          return null;
        }
        const { out } = step;
        if (!out || typeof out !== "object" || !Object.hasOwn(out, value.get)) return invalid();
        const field = (out as Record<string, Json>)[value.get];
        total += size(JSON.stringify(field)) - size(JSON.stringify(value));
        if (total > limits.input) return invalid();
        return field;
      });
      return omitted ? { is: "left-out" } : waits ? { is: "waits" } : { is: "ready", input: resolved };
    };
  });
}
