import { editThrough } from "../../contracts/compose.ts";
import type { ManagedWork } from "../../contracts/docmodel.ts";
import { noteLinks } from "../../contracts/lifecycle.ts";
import type { Caller, Of } from "../../kernel/index.ts";
import { standaloneBlockEmbed } from "../../shared/markdown/link-line.ts";
import { parse, reparse } from "../../shared/markdown/parser.ts";
import { type Journal, refused, stepOf } from "./journal.ts";
import { at } from "./places.ts";
import { perform } from "./plan.ts";
import { written } from "./show.ts";

type Edit = Of<typeof editThrough.input>;
type Embed = Pick<Edit, "file" | "at"> & Partial<Omit<Edit, "text">>;

export async function originalAt(journal: Journal, input: Embed, turn: Caller) {
  const view = await journal.read(input.file, turn);
  if (input.since !== undefined && view.version !== input.since) refused("changed");
  const tree = parse(view.text);
  const spot = at(tree, input.at, journal.register.keyOf(view.path, journal.context.look(turn)), false);
  const link = spot.blocks.length === 1 && standaloneBlockEmbed(tree, spot.blocks[0]);
  if (!link) refused("unsure");
  const path = journal.context.use(noteLinks, turn).leads(link.target, view.path);
  if (!path || path === view.path) refused("no-note");
  if (input.source !== undefined && input.source !== path) refused("changed");
  const source = await journal.read(path, turn);
  if (input.sourceSince && input.sourceSince !== source.version) refused("changed");
  const original = parse(source.text), named = original.named(link.block);
  if (named.length !== 1) refused("unsure");
  const one = named[0]!, mark = original.marks(one).find(m => m.kind === "id" && m.value === link.block);
  if (!mark) refused("unsure");
  const { from } = original.locate(one);
  const to = from + original.text.slice(from, mark.from).trimEnd().length;
  return { view, source, original, link, from, to };
}

export async function editing(journal: Journal, job: ManagedWork<Edit>, key: string) {
  const { input, turn } = job;
  const row = await perform(journal, job, key, async work => {
    const { view, source, original, link, from, to } = await originalAt(journal, input, turn);
    if (!input.text.trim()) refused("unsure");
    const changes = [{ from, to, insert: input.text.trimEnd() }];
    const checked = reparse(original, changes), now = checked.named(link.block);
    if (now.length !== 1 || checked.locate(now[0]!).from !== from) refused("unsure");
    const file = await journal.identify(source.path, turn);
    if ((await journal.read(view.path, turn)).version !== input.since) refused("changed");
    return { does: "edit", steps: [stepOf(work, source, changes, file)], release: 1 };
  });
  return written(journal, row, turn);
}
