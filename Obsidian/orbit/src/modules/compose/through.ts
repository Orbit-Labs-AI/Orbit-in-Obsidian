import type { editThrough } from "../../contracts/compose.ts";
import { noteMoments, type NoteText } from "../../contracts/docmodel.ts";
import { noteLinks } from "../../contracts/lifecycle.ts";
import type { Caller, Of } from "../../kernel/index.ts";
import { standaloneBlockEmbed } from "../../shared/markdown/link-line.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { watchPoint } from "../../shared/points.ts";
import { type Journal, refused, type Step } from "./journal.ts";
import { at } from "./places.ts";

type Edit = Of<typeof editThrough.input>;
type Embed = Pick<Edit, "file" | "at"> & Partial<Omit<Edit, "text">>;

async function embedAt(journal: Journal, input: Embed, turn: Caller) {
  const view = await journal.read(input.file, turn);
  if (input.since !== undefined && view.version !== input.since) refused("changed");
  const { context, register } = journal, eye = context.look(turn), hostKey = register.keyOf(view.path, eye);
  const tree = parse(view.text), spot = at(tree, input.at, hostKey, false);
  const link = spot.blocks.length === 1 && standaloneBlockEmbed(tree, spot.blocks[0]);
  if (!link) refused("unsure");
  const links = context.use(noteLinks, turn), path = links.leads(link.target, view.path);
  if (!path || path === view.path || register.privacy(path, eye, "existing") !== "shared") refused("no-note");
  const sourceKey = register.keyOf(path, eye);
  if (input.source !== undefined && input.source !== path || input.sourceKey && input.sourceKey !== sourceKey) refused("changed");
  const current = () => links.leads(link.target, view.path) === path
    && register.keyOf(view.path, eye) === hostKey && register.privacy(path, eye, "existing") === "shared"
    && register.keyOf(path, eye) === sourceKey;
  return { view, path, sourceKey, link, current };
}

export async function originalAt(journal: Journal, input: Embed, turn: Caller) {
  const { view, path, sourceKey, link, current } = await embedAt(journal, input, turn);
  const source = await journal.read(path, turn);
  if (!current() || source.path !== path || input.sourceSince && input.sourceSince !== source.version) refused("changed");
  const original = parse(source.text), named = original.named(link.block);
  if (named.length !== 1) refused("unsure");
  const one = named[0]!, mark = original.marks(one).find(m => m.kind === "id" && m.value === link.block);
  if (!mark) refused("unsure");
  const { from } = original.locate(one);
  const to = from + original.text.slice(from, mark.from).trimEnd().length;
  return { view, source, sourceKey, original, link, from, to, current };
}

export async function checkEdit(journal: Journal, input: Edit, turn: Caller, step: Step) {
  const provider = watchPoint(journal.context, noteMoments);
  await provider.ready;
  const moments = provider.now;
  provider.dispose();
  if (!moments) refused("changed");
  const { view, path, sourceKey, current } = await embedAt(journal, input, turn);
  if (path !== step.path || !sourceKey || sourceKey !== step.file) refused("changed");
  const seen = moments.of(view.path);
  return (now?: NoteText) => (!now || !input.sourceSince || now.version === input.sourceSince)
    && current() && moments.of(view.path) === seen;
}
