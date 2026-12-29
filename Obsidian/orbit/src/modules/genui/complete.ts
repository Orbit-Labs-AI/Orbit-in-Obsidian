import type { Language, NamedChoice } from "../../contracts/component.ts";
import type { TriggerAsking, TriggerCode } from "../../contracts/editor.ts";
import { limits } from "../../shared/block/limits.ts";
import { cutLines } from "../../shared/block/lines.ts";
import { kindsFor, linesOf, type Knows } from "../../shared/block/read.ts";
import { find, same } from "../../shared/block/words.ts";

interface Suggestion {
  readonly choice: NamedChoice;
  replace(asking: TriggerAsking): string;
}

function choices(knows: Knows, lines: string[], query: string) {
  const kinds = kindsFor(knows.kinds, knows.workspace).map(kind => ({ id: kind.name, words: kind.words, kind }));
  const { pairs, strange } = cutLines(lines, false, name => !!find(name, kinds));
  const [first, ...body] = pairs;
  const current = cutLines([query], false, () => false).pairs[0];
  const names = (options: readonly NamedChoice[]) => ({ options, at: query.length - query.trimStart().length, suffix: ": " });
  if (!first) return !current && !strange.length ? names(kinds) : null;
  const kind = find(first.name, kinds)?.hit.kind;
  if (!kind) return null;
  const keys = Object.entries(linesOf(kind, knows.workspace)).map(([id, line]) => ({ id, ...line }));
  const used = new Set(body.map(pair => find(pair.name, keys)?.hit.id));
  if (!current) return names(keys.filter(key => !used.has(key.id)));
  const key = find(current.name, keys)?.hit;
  if (!key?.takes.options || used.has(key.id)) return null;
  return { options: key.takes.options, at: current.at, suffix: "" };
}

export function completion(knows: () => Promise<Knows>, language: () => Language) {
  return {
    async find({ where, fence, query, signal }): Promise<Suggestion[]> {
      if (where !== "orbit-fence" || signal.aborted || fence === undefined || fence.length + query.length > limits.characters || /[\r\n]/u.test(query)) return [];
      const lines = fence.split("\n");
      if (lines.length > limits.lines) return [];
      const active = await knows();
      if (signal.aborted) return [];
      const available = choices(active, lines, query);
      if (!available) return [];
      const { options, at, suffix } = available;
      const prefix = same(query.slice(at));
      return options.filter(({ id, words, also = [] }) =>
        [id, words?.en, words?.zh, ...also].some(word => word && same(word).startsWith(prefix))
      ).map<Suggestion>(({ id, words }) => ({
        choice: { id, ...(words && { words }) },
        replace(now) {
          if (now.signal !== signal || now.where !== where || now.fence !== fence || now.query !== query) return now.query;
          return query.slice(0, at) + id + suffix;
        },
      }));
    },
    show({ choice }, row) {
      row.textContent = choice.words?.[language()] ?? choice.id;
      row.title = choice.id;
    },
    text: (item, asking) => item.replace(asking),
  } satisfies TriggerCode<Suggestion>;
}
