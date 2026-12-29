import { cardModule, updateCard } from "../../../src/contracts/card.ts";
import { clipboard, surroundings, web } from "../../../src/contracts/services.ts";
import type { Context, Module, Of, Service, Speaker } from "../../../src/kernel/index.ts";
import start from "../../../src/modules/card/index.ts";
import { screens } from "../../../src/ui/host.ts";
import { createFakeWeb } from "./fixtures.ts";

const sample = { copied: "", form: "computer", locked: false, fetches: 0 };
const site = createFakeWeb({ handler: async () => ({
  status: 200, headers: { "content-type": "text/html" },
  body: new TextEncoder().encode("<title>Field guide " + ++sample.fetches + "</title>"),
}) });
Object.assign(window, { handSample: sample });

export const supplied: Module[] = [{ of: cardModule, load: async () => ({ default: (context, caller) => {
  const ui = context.use(screens);
  const use = <T>(service: Service<T>, from?: Speaker): T => {
    if (service.id === web.id) return site.service as T;
    if (service.id === clipboard.id) return { write: async ({ text }: { text: string }) => { sample.copied = text; } } as T;
    if (service.id === surroundings.id) return { ...context.use(surroundings), form: sample.form } as T;
    if (service.id !== screens.id) return context.use(service, from);
    return {
      ...ui,
      stay(signal: AbortSignal) {
        const stay = ui.stay(signal);
        return { ...stay, may: (op: typeof updateCard, input: Of<typeof updateCard.input>) =>
          sample.locked && op === updateCard ? { yes: false, code: "forbidden", says: { en: "Read only", zh: "只读" } } : stay.may(op, input) };
      },
    } as T;
  };
  return start({ ...context, use } as Context, caller);
} }) }];
