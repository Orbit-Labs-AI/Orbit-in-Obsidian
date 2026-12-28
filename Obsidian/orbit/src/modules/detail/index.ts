import { blanks, detailModule, showing, type Values } from "../../contracts/detail.ts";
import { fields } from "../../contracts/editor.ts";
import { implement } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { Desk } from "./desk.ts";
import { Screen } from "./screen.ts";

export default implement(detailModule, context => {
  let desk: Desk | undefined;
  const start = () => {
    if (desk) return desk;
    const ui = context.use(screens), screen = new Screen(ui, context.use(fields));
    return desk = screen.desk = new Desk({
      stay: ui.stay(context.signal), during: signal => ui.stay(AbortSignal.any([context.signal, signal])), pressed: event => ui.pressed(event),
      tell: note => { screen.tell(note); }, report: error => { ui.host.report(error); }, say: shown => { context.emit(showing, shown); },
      wait: (ms, run) => ui.host.clock.after(ms, run), random: () => [...crypto.getRandomValues(new Uint32Array(4))].map(part => part.toString(36)).join(""),
    }, screen);
  };
  return {
    operations: {
      keepBlank(tx, { blank, by, values, sent }) {
        if (tx.get(blanks, blank)) tx.change(blanks, blank, { values, sent });
        else tx.create(blanks, { by, values, sent }, { key: blank });
      },
      dropBlank(tx, { blank }) { if (tx.get(blanks, blank)) tx.delete(blanks, blank); },
      async openItem(input, eye) { return { shown: await start().open(input, eye.by.agent !== undefined) }; },
      async openNew({ by, with: values }, eye) { return { shown: await start().openNew(by, (values ?? {}) as Values, eye.by.agent !== undefined) }; },
    },
  };
});
