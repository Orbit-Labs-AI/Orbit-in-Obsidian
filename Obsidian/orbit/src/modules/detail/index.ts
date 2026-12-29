import { blanks, copyLink, detailModule, history, showing, type BlankKey, type Values } from "../../contracts/detail.ts";
import { fields } from "../../contracts/editor.ts";
import { implement, Refusal, type Key, type Look } from "../../kernel/index.ts";
import { privateWords } from "../../shared/private.ts";
import { screens } from "../../ui/host.ts";
import { Desk } from "./desk.ts";
import { changes } from "./changes.ts";
import { drawHistory } from "./history.ts";
import { copyItemLink } from "./link.ts";
import { homesOf, type Home } from "./page.ts";
import { sameDraft } from "./rules.ts";
import { Screen } from "./screen.ts";

export default implement(detailModule, context => {
  let desk: Desk | undefined, homes = new Map<string, Home>();
  const homesReady = new Promise<void>(done => { context.modules(all => { homes = homesOf(all); done(); }); });
  const start = () => {
    if (desk) return desk;
    const ui = context.use(screens), screen = new Screen(ui, context.use(fields));
    return desk = screen.desk = new Desk({
      stay: ui.stay(context.signal), during: signal => ui.stay(AbortSignal.any([context.signal, signal])), pressed: event => ui.pressed(event),
      tell: note => { screen.tell(note); }, report: error => { ui.host.report(error); }, say: shown => { context.emit(showing, shown); },
      wait: (ms, run) => ui.host.clock.after(ms, run), random: () => [...crypto.getRandomValues(new Uint32Array(4))].map(part => part.toString(36)).join(""),
    }, screen);
  };
  const { name: workspace } = context.workspace;
  const own = (look: Look, blank: BlankKey) => {
    const row = look.get(blanks, blank);
    if (row && !sameDraft(row, look.by.person, workspace)) throw new Refusal("missing", { zh: "找不到这份草稿。", en: "This draft is not here." });
    return row !== undefined;
  };
  return {
    may(asked) {
      if (asked.operation !== copyLink || asked.by.agent || asked.by.person !== context.me) return;
      const item = (asked.input as { readonly item?: Key } | undefined)?.item;
      const home = item ? homes.get(item.split(":", 1)[0]!) : undefined;
      if (!home) return;
      const row = context.get(home.of, item!) ?? context.deleted(home.of, item!);
      if (row?.$.private) throw new Refusal("private", privateWords.noLink);
    },
    gives: { [history.id]: { draw: drawHistory } },
    operations: {
      copyLink: { async run(input, turn) { await homesReady; return await copyItemLink(context, input, turn, homes); } },
      listChanges: changes(context),
      keepBlank(tx, { blank, by, values, sent }) {
        if (own(tx, blank)) tx.change(blanks, blank, { values, sent });
        else tx.create(blanks, { by, workspace, values, sent }, { key: blank });
      },
      dropBlank(tx, { blank }) { if (own(tx, blank)) tx.delete(blanks, blank); },
      async openItem(input, eye) { return { shown: await start().open(input, eye.by.agent !== undefined) }; },
      async openNew({ by, with: values }, eye) { return { shown: await start().openNew(by, (values ?? {}) as Values, eye.by.agent !== undefined) }; },
    },
  };
});
