import { editThrough, showElsewhere, type Work } from "../../contracts/compose.ts";
import type { ManagedWork } from "../../contracts/docmodel.ts";
import { noteLinks } from "../../contracts/lifecycle.ts";
import { digest, type Caller, type Of } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { parse, reparse } from "../../shared/markdown/parser.ts";
import { idOf, spanOf } from "../../shared/markdown/place.ts";
import { type Journal, refused, stepOf, type Step } from "./journal.ts";
import { leadsIn } from "./links.ts";
import { at, insert } from "./places.ts";
import { perform } from "./plan.ts";
import { originalAt } from "./through.ts";

export async function written(journal: Journal, row: Work, turn: Caller) {
  if (row.state !== "done") refused("changed");
  const note = await journal.read(row.steps.at(-1)!.path, turn);
  return { work: row.work, since: note.version };
}

export async function editing(journal: Journal, job: ManagedWork<Of<typeof editThrough.input>>, key: string) {
  const { input, turn } = job;
  const row = await perform(journal, job, key, async work => {
    const { source, sourceKey, original, link, from, to } = await originalAt(journal, input, turn);
    if (!input.text.trim()) refused("unsure");
    const changes = [{ from, to, insert: input.text.trimEnd() }];
    const checked = reparse(original, changes), now = checked.named(link.block);
    if (now.length !== 1 || checked.locate(now[0]!).from !== from) refused("unsure");
    const file = await journal.identify(source.path, turn);
    if (!file || sourceKey && file !== sourceKey) refused("changed");
    return { does: "edit", steps: [stepOf(work, source, changes, file)], release: 1 };
  });
  return written(journal, row, turn);
}

type Show = Of<typeof showElsewhere.input>;
export async function showing(journal: Journal, job: ManagedWork<Show>, key: string) {
  const { input, turn } = job;
  const row = await perform(journal, job, key, async work => {
    const source = await journal.read(input.file, turn), target = await journal.read(input.to, turn);
    if (source.path === target.path) refused("same");
    if (input.since && input.since !== source.version || input.toSince && input.toSince !== target.version) refused("changed");
    const file = await journal.identify(source.path, turn), to = await journal.identify(target.path, turn);
    const tree = parse(source.text), spot = at(tree, input.block, file, false), block = spot.blocks[0];
    if (spot.blocks.length !== 1 || spot.section) refused("unsure");
    const links = journal.context.use(noteLinks, turn), name = leadsIn(links, source.path, target.path).old("wiki");
    if (/[#|\[\]\n]/.test(name)) refused("unsure");
    const { from, to: end } = spanOf(tree, spot), steps: Step[] = [];
    let body: string;
    if (input.as === "copy") {
      const day = localDay(journal.context.now());
      body = "> [!quote] [[" + name + "]] · " + day + "\n> " + source.text.slice(from, end).replaceAll("\n", "\n> ");
    } else {
      let id = idOf(tree, block);
      if (!id) {
        id = "orbit-" + digest(work).slice(0, 10);
        const mark = (block.kind === "paragraph" ? " " : "\n\n") + "^" + id;
        const changes = [{ from: end, to: end, insert: mark }];
        const next = reparse(tree, changes);
        if (next.named(id).length !== 1 || next.locate(next.named(id)[0]!).from !== from) refused("unsure");
        steps.push(stepOf(work, source, changes, file));
      } else if (tree.named(id).length !== 1) refused("unsure");
      body = "![[" + name + "#^" + id + "]]";
    }
    const add = insert(parse(target.text), input, to, body, "");
    steps.push(stepOf(work, target, add.edits, to));
    return { does: "show", steps, release: steps.length - 1 };
  });
  return written(journal, row, turn);
}
