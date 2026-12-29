import type { Kind, Language } from "../../contracts/component.ts";
import type { TriggerCode } from "../../contracts/editor.ts";
import { doing, read, type Knows } from "../../shared/block/read.ts";
import { write } from "../../shared/block/write.ts";

export function examples(knows: Knows, language: Language, query = "") {
  const found: { kind: Kind; text: string }[] = [];
  for (const kind of knows.kinds) {
    if (![kind.name, kind.words.zh, kind.words.en].some(word => word.toLowerCase().includes(query.trim().toLowerCase()))) continue;
    for (const example of kind.examples) {
      const block = read(example[language], knows);
      if (!block.kind || block.findings.some(f => f.level !== "loose")) continue;
      const id = doing(kind, block.values);
      const act = id ? knows.act(id) : null;
      if (id && !act) continue;
      found.push({ kind, text: write(block, act) });
      break;
    }
  }
  return found;
}

export function insertion(knows: () => Promise<Knows>, language: () => Language): TriggerCode<ReturnType<typeof examples>[number]> {
  return {
    notAfter: /\S/u,
    find: async ({ query }) => examples(await knows(), language(), query),
    show({ kind }, row) {
      row.textContent = kind.words[language()];
      row.title = kind.when[language()];
    },
    text: item => "```orbit\n" + item.text + "\n```\n",
  };
}
