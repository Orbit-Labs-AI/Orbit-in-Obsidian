import { desk } from "../../contracts/agent.ts";
import { remembersItself, type Source } from "../../contracts/memory.ts";
import type { By, Context, Eye, Tx } from "../../kernel/index.ts";
import { refuse } from "./about.ts";
import { checkUndo } from "./entries.ts";
import { wordsStand, type createPlaces } from "./places.ts";

export function checkedWriter(context: Context, placeNow: ReturnType<typeof createPlaces>["placeNow"]) {
  let owner: ((by: By) => boolean) | undefined;
  context.defer(context.items(desk, ([here]) => { owner = here?.code?.askedByOwner; }));

  function allowed(by: By) {
    if (!owner?.(by)) refuse("not-asked");
    if (!context.setting(remembersItself)) refuse("not-wanted");
  }
  return <I extends { readonly sources?: readonly Source[] }, O>(write: (tx: Tx, input: I) => O) => ({
    checkUndo,
    async look({ sources = [] }: I, eye: Eye) {
      if (!eye.by.agent) return;
      if (!sources.length || sources.some(one => !one.words?.trim())) refuse("no-source");
      allowed(eye.by);
      await context.work.run({ lane: "now", signal: eye.signal }, async as => {
        for (const source of sources) {
          const now = await placeNow(as, source.at, eye);
          if (source.gone || typeof now === "string" || !wordsStand(now.words, source.words)) refuse("not-there");
        }
      });
    },
    do(tx: Tx, input: I) {
      if (tx.by.agent) allowed(tx.by);
      return write(tx, input);
    },
  });
}
