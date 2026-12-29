import { syncStatus } from "../../contracts/sync.ts";
import type { Stay } from "../../kernel/index.ts";
import { follow } from "./follow.ts";
import { calm, item, type Status } from "./said.ts";

export const statusItem = (stay: Stay, show: (state: { readonly words: string; readonly tone?: "quiet" | "attention" }) => void) => {
  let last: Status | null = null;
  follow(stay, syncStatus, () => ({}), now => {
    last = calm(last, now);
    const { words, tone } = item(last);
    show({ words: words ? stay.say({ zh: words[0], en: words[1] }) : "", tone });
  }, why => { console.error(why); show({ words: "" }); });
};
