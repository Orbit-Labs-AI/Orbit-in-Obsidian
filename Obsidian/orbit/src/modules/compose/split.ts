import { leaveSetting, limits, splitNote } from "../../contracts/compose.ts";
import { checkName, nameProblems } from "../../contracts/document.ts";
import type { ManagedWork } from "../../contracts/docmodel.ts";
import { noteLinks } from "../../contracts/lifecycle.ts";
import { Refusal, type Of } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { apply } from "../../shared/markdown/text.ts";
import { spotOf } from "../../shared/markdown/place.ts";
import { carry } from "./carry.ts";
import { type Journal, refused, stepOf, titleOf } from "./journal.ts";
import { leadsIn, leaveBehind, redirected } from "./links.ts";
import { mapping, selected } from "./places.ts";
import { incoming, perform } from "./plan.ts";

type Split = Of<typeof splitNote.input>;
export async function splitting(journal: Journal, job: ManagedWork<Split>, key: string) {
  const { input, turn } = job;
  const row = await perform(journal, job, key, async work => {
    const source = await journal.read(input.file, turn), tree = parse(source.text);
    if (input.since && input.since !== source.version) refused("changed");
    const file = await journal.identify(source.path, turn);
    const headings = tree.roots.filter(block => block.kind === "heading");
    const level = input.level ?? [1, 2, 3, 4, 5, 6].find(k => headings.filter(h => h.level === k).length > 1);
    const chosen = input.only ? selected(tree, input.only, file).map(item => item.spot.blocks[0]) : undefined;
    const sections = headings.filter(h => (!chosen || chosen.includes(h)) && h.level === level);
    if (!sections.length || chosen && sections.length !== chosen.length) throw new Refusal("no-headings", splitNote.refuses["no-headings"]);
    if (sections.length > limits.parts) refused("unsure");
    const paths = new Set<string>(), links = journal.context.use(noteLinks, turn), blank = parse("");
    const parts = [];
    for (const heading of sections) {
      const title = tree.plainText(heading).trim();
      const { out } = await turn.call(checkName, { path: input.folder ?? source.path, title });
      if (out.problem) throw new Refusal(out.problem, nameProblems[out.problem]);
      if (!out.path) refused("no-note");
      const folded = out.path.normalize("NFC").toUpperCase();
      if (paths.has(folded)) throw new Refusal("taken", nameProblems.taken);
      paths.add(folded);
      const spot = spotOf([heading], true), leads = leadsIn(links, source.path, out.path);
      const carried = carry(tree, [spot], blank, leads);
      const text = carried.text + (carried.definitions ? "\n\n" + carried.definitions : "") + "\n";
      parts.push({ spot, leads, carried, text, path: out.path });
    }
    const changes = parts.map(({ path, carried }) => ({ from: source.path, to: path, parts: carried.parts, making: true }));
    let cross = 0;
    const targets = parts.map(({ text, path, spot }) => {
      const before = parse(text);
      const across = changes.flatMap(change => change.to === path ? [] : redirected(links, before, path, source.path, change.parts, change.to, true));
      cross += across.length;
      const body = apply(text, across.sort((a, b) => a.from - b.from));
      const target = parse(body), first = target.roots[0];
      if (first?.kind !== "heading") refused("unsure");
      const step = stepOf(work, { path, text: "" }, [{ from: 0, to: 0, insert: body }], undefined, true);
      return { step, pair: mapping(tree, spot, target, spotOf([first], true)) };
    });
    const inbound = await incoming(journal, turn, work, changes, limits.steps - parts.length - 1);
    const leave = input.leave ?? journal.context.setting(leaveSetting);
    const marks = parts.map(({ path, carried }) => leaveBehind(links, source.path, path, leave, [], carried.parts.ids, inbound.keep, true));
    const spots = parts.map(part => part.spot);
    const removal = carry(tree, spots, blank, parts[0]!.leads, marks);
    const edits = removal.old.filter(edit => !edit.insert || marks.includes(edit.insert) || edit.from === tree.text.length);
    for (const { carried } of parts) {
      for (const change of carried.old) {
        if (!change.insert || change.from === tree.text.length || edits.some(edit => edit.from <= change.from && change.to <= edit.to)) continue;
        edits.push(change);
      }
    }
    const steps = [...targets.map(part => part.step), ...inbound.steps], release = steps.length;
    steps.push(stepOf(work, source, edits.sort((a, b) => a.from - b.from), file));
    const routes = targets.map(({ pair }, target) => ({ source: release, target, version: source.version, blocks: [pair] }));
    return { does: "split", steps, release, routes, links: inbound.count + cross + parts.reduce((n, p) => n + p.carried.links, 0), footnotes: removal.footnotes };
  });
  const made = row.steps.filter(step => step.does === "make" && step.is === "done").map(({ path }) => ({ path, title: titleOf(path) }));
  return { work: row.work, along: row.along, twice: row.state === "twice", stayed: row.stayed, made };
}
