import { searchModule, searchMoved } from "../../contracts/search.ts";
import { implement } from "../../kernel/index.ts";
import { copy } from "./copy.ts";
import { door, indexState } from "./door.ts";
import { kept } from "./kept.ts";
import { SearchItems } from "./items.ts";
import { keepSearch } from "./keep.ts";
import { page } from "./page/index.ts";

export default implement(searchModule, async context => {
  const keep = await keepSearch(context);
  const items = new SearchItems(context, {
    sendItems: message => keep.sendItems(message),
    closed: path => keep.closed(path),
    changed: () => context.emit(searchMoved, keep.status().notes),
  });
  keep.onReset(() => items.reset());
  return {
    gives: {
      "search.index": indexState,
      "search.main": async (screen, stay) => {
        items.open(screen.signal, stay);
        await keep.open(screen.signal);
        if (!screen.signal.aborted) return page(screen, stay);
      },
    },
    operations: {
      ...door(context, file => keep.closed(file)),
      ...kept(context),
      copyFound: copy(context),
      find: (input, eye) => keep.find(input, eye.signal, run => items.find(input, eye, run)),
      searchStatus: () => keep.status(),
      rebuildIndex: { run: () => keep.rebuild() },
    },
  };
});
