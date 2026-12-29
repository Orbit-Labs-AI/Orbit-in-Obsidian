import { searchModule, searchMoved } from "../../contracts/search.ts";
import { implement } from "../../kernel/index.ts";
import { SearchItems } from "./items.ts";
import { keepSearch } from "./keep.ts";

export default implement(searchModule, async context => {
  const keep = await keepSearch(context);
  const items = new SearchItems(context, {
    sendItems: message => keep.sendItems(message),
    closed: path => keep.closed(path),
    changed: () => context.emit(searchMoved, keep.status().notes),
  });
  keep.onReset(() => items.reset());
  return {
    operations: {
      find: (input, eye) => keep.find(input, eye.signal, run => items.find(input, eye, run)),
      searchStatus: () => keep.status(),
      rebuildIndex: { run: () => keep.rebuild() },
    },
  };
});
