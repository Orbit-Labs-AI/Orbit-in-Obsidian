import { blanks, detailModule, history, openNote, showing, type BlankKey, type Values } from "../../contracts/detail.ts";
import { fileRegister } from "../../contracts/document.ts";
import { watchPoint } from "../../shared/points.ts";
import { fields } from "../../contracts/editor.ts";
import { implement, Refusal, type Look } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { toast } from "../../ui/index.ts";
import { Desk } from "./desk.ts";
import { changes } from "./changes.ts";
import { drawHistory } from "./history.ts";
import { detailDraftPlace } from "./draft-place.ts";
import { copyItemLink } from "./link.ts";
import { homesOf, Page, type Home } from "./page.ts";
import { Pair } from "./pair.ts";
import { sameDraft } from "./rules.ts";
import { Screen } from "./screen.ts";
import { Side } from "./side.ts";

const note = { offered: ["Agent 想让你看一处笔记", "An agent wants to show you a place in a note"], show: ["查看", "Show"], gone: ["笔记已打开，但那一处已经不在了", "The note is open, but that place is gone"] } as const;

export default implement(detailModule, context => {
  let pair: Pair | undefined, homes = new Map<string, Home>();
  const homesReady = new Promise<void>(done => {
    context.defer(context.modules(all => { homes = homesOf(all); done(); }));
  });
  const seated = <S extends Screen>(screen: S, all: Pair): S => {
    const { ui } = screen, desk = screen.desk = new Desk({
      stay: ui.stay(context.signal), during: signal => ui.stay(AbortSignal.any([context.signal, signal])), pressed: event => ui.pressed(event),
      tell: note => { screen.tell(note); }, report: error => { ui.host.report(error); },
      say: shown => {
        context.emit(showing, shown);
        const other = shown.open ? null : all.left(desk)?.top;
        if (other instanceof Page) context.emit(showing, { item: other.key, open: true });
      },
      wait: (ms, run) => ui.host.clock.after(ms, run), random: () => [...crypto.getRandomValues(new Uint32Array(4))].map(part => part.toString(36)).join(""),
    }, screen);
    return screen;
  };
  const start = (): Pair => {
    if (pair) return pair;
    const all = new Pair(near => seated(new Screen(context.use(screens), context.use(fields), all, near), all));
    return pair = all;
  };
  const register = watchPoint(context, fileRegister);
  const { name: workspace } = context.workspace;
  const own = (look: Look, blank: BlankKey) => {
    const row = look.get(blanks, blank);
    if (row && !sameDraft(row, look.by.person, workspace)) throw new Refusal("missing", { zh: "找不到这份草稿。", en: "This draft is not here." });
    return row !== undefined;
  };
  return {
    gives: {
      "detail.draft-place": detailDraftPlace(context),
      [history.id]: { draw: drawHistory },
      "detail.side": (view, stay) => { const all = start(); seated(new Side(context.use(screens), context.use(fields), all, view), all).begin(stay); },
    },
    operations: {
      copyLink: { async run(input, turn) { await homesReady; return await copyItemLink(context, input, turn, homes); } },
      listChanges: changes(context),
      keepBlank(tx, { blank, by, values, sent }) {
        if (own(tx, blank)) tx.change(blanks, blank, { values, sent });
        else tx.create(blanks, { by, workspace, values, sent }, { key: blank });
      },
      dropBlank(tx, { blank }) { if (own(tx, blank)) tx.delete(blanks, blank); },
      async openItem(input, eye) { return { shown: await start().open(input, eye.by.agent !== undefined) }; },
      async openNote({ file, line, block, words, beside }, eye) {
        await register.ready;
        const found = register.now?.about(file, eye), ui = context.use(screens), place = line === undefined && !block && !words ? undefined : { ...line !== undefined && { line }, ...block && { block }, ...words && { words } };
        if (!found || found.is !== "here") throw new Refusal("missing", openNote.refuses.missing);
        const show = async () => {
          const at = await ui.notes.show(found.path, place, { fresh: !!beside });
          if (at === "none") throw new Refusal("missing", openNote.refuses.missing);
          if (at === "gone") toast(ui.here, { key: "detail:note", text: note.gone, tone: "warn" });
          return at;
        };
        if (!eye.by.agent) return { shown: await show() === "shown" ? "place" as const : "note" as const };
        toast(ui.here, { key: "detail:note", text: note.offered, action: { label: note.show, onPress: async () => { await show(); } }, lasting: true, arrives: true });
        return { shown: "offered" as const };
      },
      async openNew({ by, with: values }, eye) { return { shown: await start().used.desk.openNew(by, (values ?? {}) as Values, eye.by.agent !== undefined) }; },
    },
  };
});
