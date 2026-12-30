import { searchModule, searchMoved } from "../../contracts/search.ts";
import { implement } from "../../kernel/index.ts";
import { copy } from "./copy.ts";
import { door, indexState } from "./door.ts";
import { listExcerptsOf, searchFiles } from "./files.ts";
import { kept } from "./kept.ts";
import { SearchItems } from "./items.ts";
import { isMobile, keepSearch } from "./keep.ts";
import { Meaning } from "./meaning.ts";
import { page } from "./page/index.ts";
import { Ranking } from "./rank.ts";

export default implement(searchModule, async context => {
  const attachments = searchFiles(context, { closed: path => keep.closed(path) });
  const keep = await keepSearch(context, {
    readWords: (file, signal, background) => attachments.words(file, signal, background),
    forgetWords: change => attachments.forget(change),
    ocrGate: attachments.gate,
  });
  const mobile = isMobile(context), draw = page(context);
  const changed = () => context.emit(searchMoved, keep.status().notes);
  const items = new SearchItems(context, {
    sendItems: message => keep.sendItems(message),
    closed: path => keep.closed(path),
    isMeant: () => meaning.status(keep.meant) !== null,
    changed,
  });
  const meaning = new Meaning(context, {
    meaning: message => keep.meaning(message),
    tell: message => keep.tell(message),
    isCurrent: of => "path" in of ? keep.holds(of.path, of.revision) : items.holds(of.set),
    changed,
  }, mobile), ranking = new Ranking(context, mobile);
  keep.onReset(() => items.reset());
  keep.onSenses({ hear: message => meaning.hear(message), awake: () => { meaning.begin(); meaning.more(); } });
  return {
    gives: {
      "search.index": indexState,
      "search.main": async (screen, stay) => {
        items.open(screen.signal, stay);
        await keep.open(screen.signal);
        if (!screen.signal.aborted) return draw(screen, stay);
      },
    },
    operations: {
      ...door(context, file => keep.closed(file)),
      ...kept(context),
      copyFound: copy(context),
      listExcerpts: listExcerptsOf(attachments),
      find: (input, eye) => keep.find(input, eye.signal, run => {
        const { version } = items, found = items.find(input, eye, set => meaning.find(input, eye, sense => run(set, sense)));
        return ranking.find(input, eye, found, answer => items.version === version && keep.isFresh(answer));
      }),
      searchStatus: () => ({ ...keep.status(), meaning: meaning.status(keep.meant) }),
      rebuildIndex: { run: () => keep.rebuild() },
    },
  };
});
