import { keepRecent, recentSearches, savedSearches, saveSearch, type SavedSearch, type searchModule } from "../../contracts/search.ts";
import { Refusal, type Context, type Implementation, type Tx } from "../../kernel/index.ts";

type Kept = Pick<Implementation<typeof searchModule>["operations"], "saveSearch" | "deleteSearch" | "rememberSearch" | "forgetSearches">;

function requireMine(tx: Tx, search: SavedSearch) {
  if (!tx.get(savedSearches, search)?.$.private) throw new Refusal("missing", { zh: "找不到这条搜索。", en: "This search is missing." });
}

export function kept(context: Context): Kept {
  return {
    saveSearch(tx, { search, name, question }) {
      name = name.trim();
      if (!name) throw new Refusal("no-name", saveSearch.refuses["no-name"]);
      if (!search) return { search: tx.create(savedSearches, { name, question }, { private: true }) };
      requireMine(tx, search);
      tx.change(savedSearches, search, { name, question });
      return { search };
    },
    deleteSearch(tx, { search }) {
      requireMine(tx, search);
      tx.delete(savedSearches, search);
    },
    rememberSearch(tx, { question }) {
      if (!context.setting(keepRecent)) return;
      const same = JSON.stringify(question);
      const previous = [...tx.all(recentSearches)].find(one => JSON.stringify(one.question) === same);
      if (previous) tx.change(recentSearches, previous.recent, { asked: tx.now });
      else tx.create(recentSearches, { question, asked: tx.now });
    },
    forgetSearches(tx, { recent }) {
      if (recent) tx.delete(recentSearches, recent);
      else for (const row of [...tx.all(recentSearches)]) tx.delete(recentSearches, row.recent);
    },
  };
}
