import { detailModule } from "../../../src/contracts/detail.ts";
import { docmodelModule, getBlocks } from "../../../src/contracts/docmodel.ts";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import type { Handle } from "../../../src/contracts/mention.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { createTask, taskModule, type TaskKey } from "../../../src/contracts/task.ts";
import type { Key, Module } from "../../../src/kernel/index.ts";
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { Lab } from "./lab.ts";

export const NOTE = "Notes/Harbour.md", LINE = "Nine of the boats pay.", NOW = `# Harbour\n\n${LINE}\n\nThe rest is typed later.\n`;
export const parts: readonly Module[] = [
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") }, { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
];
export type Harbour = Lab & { readonly notes: MemoryPages };
export async function harbour(extra: readonly Module[] = []): Promise<Harbour> {
  const notes = new MemoryPages();
  notes.files.set(NOTE, NOW);
  return Object.assign(await new Lab({ notes, more: [...parts, ...extra] }).open(), { notes });
}
export const here = (on: Handle["on"], seen: string | null = null, words: string | null = null): Handle => ({ on, seen, words, why: "here" });
export const about = (key: Key, why: Handle["why"] = "here"): Handle => ({ ...here({ to: "item", item: key }), why });
export const taskIn = async (lab: Lab): Promise<TaskKey> => (await lab.soon(lab.orbit.me.call(createTask, { title: "Paint the quay", description: "Blue, before the regatta." }))).out.tasks[0]!;

/** Asks as the note itself does: with the whole place of the paragraph, the version and its words. */
export async function aboutLine(lab: Harbour, key: string, path = NOTE) {
  const pane = lab.notes.open(path), { out: { file } } = await lab.soon(lab.orbit.me.call(ensureFile, { path })), { out: { version } } = await lab.soon(lab.orbit.me.call(getBlocks, { file }));
  const tree = parse(pane.text), place = placeOf(tree, file, spotOf([tree.roots.find(block => tree.source(block) === LINE)!]));
  const type = (was: string, now: string): void => { const from = pane.text.indexOf(was); pane.type({ from, to: from + was.length, insert: now }); };
  const save = (): void => { lab.notes.files.set(path, pane.text); };
  return { pane, type, save, request: lab.request({ key, answer: "below", about: [here({ to: "place", place }, version, LINE)] }) };
}
