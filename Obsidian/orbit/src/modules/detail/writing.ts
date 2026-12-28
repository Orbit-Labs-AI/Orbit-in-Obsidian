import { service } from "../../kernel/index.ts";
import type { Life } from "../../ui/index.ts";
import type { Fields } from "../../ui/rich-field/index.ts";

type Bound = { readonly [K in keyof Fields]: Fields[K] extends (host: never, ...rest: infer R) => infer O ? (...rest: R) => O : never };
export type Writing = (life: Life) => Bound;
export const fields = service<Writing>("editor.fields", { zh: "这里不能写文字。", en: "Text cannot be written here." });
