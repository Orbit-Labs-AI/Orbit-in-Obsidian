import { joinNotes, limits, works, type Route } from "../../contracts/compose.ts";
import { rawBackLimit, type ManagedWork, type NoteText } from "../../contracts/docmodel.ts";
import { noteLinks } from "../../contracts/lifecycle.ts";
import { digest, Refusal, type Of } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { spotOf } from "../../shared/markdown/place.ts";
import { apply } from "../../shared/markdown/text.ts";
import { minimalChange, type MarkdownTree } from "../../shared/markdown/tree.ts";
import { editYaml, type YamlOperation } from "../../shared/markdown/yaml.ts";
import { carry } from "./carry.ts";
import { type Journal, refused, requireRestorable, stepOf, titleOf, type Step } from "./journal.ts";
import { leadsIn, redirected } from "./links.ts";
import { mapping } from "./places.ts";
import { incoming, perform, type Redirect } from "./plan.ts";

function properties(notes: NoteText[]) {
  const values = notes.map(note => {
    const result = editYaml(note.text, []);
    if (!result.ok) refused("managed");
    return result.values;
  });
  const edits: YamlOperation[] = [];
  for (const key of ["tags", "aliases"]) {
    const all = new Set<string>();
    for (const row of values) {
      const list = row[key];
      if (list == null) continue;
      for (const value of Array.isArray(list) ? list : [list]) {
        if (typeof value !== "string") refused("managed");
        all.add(value);
      }
    }
    if (all.size) edits.push({ kind: "set", key, value: [...all] });
  }
  const result = editYaml(notes[0]!.text, edits);
  if (!result.ok) refused("managed");
  return result.text;
}

function deepen(tree: MarkdownTree) {
  return apply(tree.text, tree.roots.flatMap(block => {
    if (block.kind !== "heading" || block.level >= 6) return [];
    const { from, to } = tree.locate(block);
    if (block.setext) return [{ from, to, insert: "#".repeat(block.level + 1) + " " + tree.source(block).replace(/\n[ \t]*[=-]+[ \t]*$/, "") }];
    return [{ from, to: from, insert: "#" }];
  }));
}

type Join = Of<typeof joinNotes.input>;
export async function joining(journal: Journal, job: ManagedWork<Join>, key: string) {
  const { input, turn } = job;
  const row = await perform(journal, job, key, async work => {
    if (!input.files.length) throw new Refusal("few", joinNotes.refuses.few);
    const target = await journal.read(input.into ?? input.files[0]!, turn), links = journal.context.use(noteLinks, turn);
    const notes = [target], seen = new Set<string>(), door = await journal.notes;
    const targetFile = await journal.identify(target.path, turn);
    for (const file of input.files) {
      const source = await door.read({ file, snapshot: !input.keep }, turn);
      if (seen.has(source.path)) refused("same");
      seen.add(source.path);
      if (source.path !== target.path) notes.push(source);
    }
    if (notes.length < 2) throw new Refusal("few", joinNotes.refuses.few);
    const reunion = input.keep || input.headings ? undefined : [...journal.context.own.all(works)].reverse().find(item => {
      if (!item.shared || item.does !== "split" || item.state !== "done" || item.routes?.length !== notes.length - 1) return false;
      const last = item.steps.at(-1)!;
      return last.path === target.path && last.after === digest(target.text) && journal.valid(last, turn, item.shared)
        && notes.slice(1).every((note, i) => {
          const step = item.steps[i]!;
          return step.does === "make" && step.path === note.path && step.after === digest(note.text) && journal.valid(step, turn, item.shared);
        });
    });
    const headings = !reunion && input.headings !== false;
    let text = properties(notes), footnotes = 0, count = 0;
    if (headings && seen.has(target.path)) {
      const raised = deepen(parse(text)), tree = parse(raised);
      const first = tree.roots.find(root => root.kind !== "properties");
      const start = first ? tree.locate(first).from : raised.length;
      text = raised.slice(0, start) + "# " + titleOf(target.path) + "\n\n" + raised.slice(start);
    }
    const changes: Redirect[] = [], trash: Step[] = [], sections = [];
    for (const source of notes.slice(1)) {
      const tree = parse(source.text), blocks = tree.roots.filter(root => root.kind !== "properties");
      if (!input.keep) requireRestorable(source.text, tree);
      const title = titleOf(source.path), spot = spotOf(blocks);
      const carried = blocks.length ? carry(tree, [spot], parse(text), leadsIn(links, source.path, target.path)) : null;
      const body = carried?.text ?? "", prefix = headings ? "# " + title + "\n\n" : "";
      text = text.trimEnd() + "\n\n" + prefix;
      const start = text.length;
      text += (headings ? deepen(parse(body)) : body) + "\n";
      footnotes += carried?.footnotes ?? 0;
      count += carried?.links ?? 0;
      if (input.keep) continue;
      if (source.raw === undefined || JSON.stringify(source.raw).length > rawBackLimit) refused("managed");
      const file = await journal.identify(source.path, turn);
      const step = stepOf(work, source, [], file);
      trash.push({ ...step, does: "trash", text: source.raw });
      sections.push({ tree, blocks, start, version: source.version });
      changes.push({ from: source.path, to: target.path, parts: { headings: new Set(), ids: new Map(), ...carried?.parts, whole: headings || reunion ? title : "" } });
    }
    const inbound = await incoming(journal, turn, work, changes, limits.steps - trash.length - 1);
    const before = parse(text);
    const own = changes.flatMap(change => redirected(links, before, target.path, change.from, change.parts, target.path)).sort((a, b) => a.from - b.from);
    text = reunion ? apply(target.text, reunion.steps.at(-1)!.back) : apply(text, own);
    const next = parse(text);
    const routes: Route[] = [], steps = [stepOf(work, target, [minimalChange(target.text, text)], targetFile), ...inbound.steps];
    const release = steps.length;
    for (const [i, { tree, blocks, start, version }] of sections.entries()) {
      if (reunion?.routes) {
        const pairs = reunion.routes[i]!.blocks.map(pair => ({
          was: pair.is, is: pair.was, start: pair.now!, end: pair.until!, now: pair.start!, until: pair.end!,
        }));
        routes.push({ source: release + i, target: 0, version, blocks: pairs });
        continue;
      }
      const offset = start + own.filter(edit => edit.to <= start).reduce((shift, edit) => shift + edit.insert.length + edit.from - edit.to, 0);
      const followers = next.roots.filter(root => next.locate(root).from >= offset);
      const pairs = blocks.flatMap((block, j) => {
        const now = followers[j];
        return now && now.kind === block.kind ? [mapping(tree, spotOf([block]), next, spotOf([now]))] : [];
      });
      routes.push({ source: release + i, target: 0, version, blocks: pairs });
    }
    if (inbound.keep && trash.length) refused("unsure");
    return { does: "join", steps: [...steps, ...trash], release, routes, links: count + own.length + inbound.count, footnotes };
  });
  return { work: row.work, path: row.steps[0]!.path, along: row.along, stayed: row.stayed, twice: row.state === "twice" };
}
