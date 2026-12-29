import { editThrough } from "../../contracts/compose.ts";
import type { ManagedWork } from "../../contracts/docmodel.ts";
import { noteLinks } from "../../contracts/lifecycle.ts";
import type { Of } from "../../kernel/index.ts";
import { parse, reparse } from "../../shared/markdown/parser.ts";
import { type Journal, refused, stepOf } from "./journal.ts";
import { at } from "./places.ts";
import { perform } from "./plan.ts";
import { written } from "./show.ts";

type Edit = Of<typeof editThrough.input>;
export async function editing(journal: Journal, job: ManagedWork<Edit>, key: string) {
  const { input, turn } = job;
  const row = await perform(journal, job, key, async work => {
    const view = await journal.read(input.file, turn), tree = parse(view.text);
    if (view.version !== input.since) refused("changed");
    const spot = at(tree, input.at, journal.register.keyOf(view.path, journal.context.look(turn)), false);
    const block = spot.blocks[0], links = tree.inline(block), link = links[0];
    if (spot.blocks.length !== 1 || block.kind !== "paragraph" || !tree.roots.includes(block)
      || link?.kind !== "wikilink" || links.length !== 1 || !link.embed || !link.block
      || tree.source(block).trim() !== view.text.slice(link.from, link.to)) refused("unsure");
    const path = journal.context.use(noteLinks, turn).leads(link.target, view.path);
    if (!path || path === view.path) refused("no-note");
    const source = await journal.read(path, turn);
    if (input.sourceSince && input.sourceSince !== source.version) refused("changed");
    const original = parse(source.text), named = original.named(link.block);
    if (named.length !== 1 || !input.text.trim()) refused("unsure");
    const one = named[0]!, mark = original.marks(one).find(m => m.kind === "id" && m.value === link.block);
    if (!mark) refused("unsure");
    const { from } = original.locate(one);
    const to = from + original.text.slice(from, mark.from).trimEnd().length;
    const changes = [{ from, to, insert: input.text.trimEnd() }];
    const checked = reparse(original, changes), now = checked.named(link.block);
    if (now.length !== 1 || checked.locate(now[0]!).from !== from) refused("unsure");
    const file = await journal.identify(source.path, turn);
    if ((await journal.read(view.path, turn)).version !== input.since) refused("changed");
    return { does: "edit", steps: [stepOf(work, source, changes, file)], release: 1 };
  });
  return written(journal, row, turn);
}
