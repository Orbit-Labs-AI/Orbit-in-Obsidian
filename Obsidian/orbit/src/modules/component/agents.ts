import {
  blockLimits, toText,
  type checkBlocks, type Finding, type getBlock, type listKinds,
} from "../../contracts/component.ts";
import { getBlocks, patchNote, type ManagedNotes, type NoteText } from "../../contracts/docmodel.ts";
import { archivedPath } from "../../contracts/document.ts";
import { Refusal, type Context, type Eye, type Of, type Speaker } from "../../kernel/index.ts";
import { inputLines } from "../../shared/block/bind.ts";
import { place } from "../../shared/block/place.ts";
import { kindsFor, linesFor, linesOf, read } from "../../shared/block/read.ts";
import { say } from "../../shared/block/say.ts";
import { still } from "../../shared/block/still.ts";
import { find as findName, words } from "../../shared/block/words.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find as findPlace, type Place } from "../../shared/markdown/place.ts";
import { readOldBlock } from "./old.ts";
import { blockBody, blockFenceOf, componentBlocksOf, headingsOf, isComponentCode, placeFor, type BlockRegistry } from "./world.ts";

type CheckInput = Of<typeof checkBlocks.input>;
type CheckOutput = Of<typeof checkBlocks.output>;
type GetInput = Of<typeof getBlock.input>;
type GetOutput = Of<typeof getBlock.output>;
type ToTextInput = Of<typeof toText.input>;
type ToTextOutput = Of<typeof toText.output>;
type ListInput = Of<typeof listKinds.input>;
type ListOutput = Of<typeof listKinds.output>;

export interface NotesDoor {
  read(file: string, eye: Eye): Promise<NoteText>;
}

const noNote = words("There is no such note.", "没有这篇笔记。");
const goneBlock = words("The block is no longer in the note.", "笔记中已没有这个块。");
const noBlock = words("There is no interactive block at this place.", "这个位置不是交互块。");
const unclosedFence = words("The closing ``` is missing.", "漏了结尾的 ```。");

function formatFindings(
  findings: readonly Finding[],
  language: "en" | "zh",
): CheckOutput["blocks"][number]["findings"] {
  return findings.slice(0, 200).map(one => ({
    line: one.line,
    level: one.level,
    code: one.code,
    says: one.says[language].slice(0, 1_000),
    ...(one.repair ? { repair: one.repair } : {}),
  }));
}

function withOffModule(
  text: string,
  findings: readonly Finding[],
  registry: BlockRegistry,
  workspace: "alone" | "team",
): readonly Finding[] {
  const firstLine = text.split(/\r\n?|\n/, 1)[0] ?? "";
  const off = registry.offKind(firstLine, workspace);
  if (!off) return findings;
  const modName = off.module.of.name ?? off.module.of.words ?? words(off.module.of.id, off.module.of.id);
  const offFinding: Finding = {
    line: 1,
    from: 0,
    to: firstLine.length,
    code: "kind",
    level: "wrong",
    says: words(
      `“${off.kind.words.en}” belongs to “${modName.en}”, which is switched off.`,
      `“${off.kind.words.zh}”属于已停用的模块“${modName.zh}”。`,
    ),
  };
  return [offFinding, ...findings.filter(one => !(one.line === 1 && one.code === "kind"))];
}

export function createNotesDoor(context: Context): { readonly door: NotesDoor; set(notes: ManagedNotes): void } {
  let current: ManagedNotes | undefined;
  const ready = Promise.withResolvers<ManagedNotes>();
  context.defer(() => ready.reject(new Refusal("off", words("Component module stopped.", "组件框架已停用。"))));
  return {
    set(notes: ManagedNotes) {
      current = notes;
      ready.resolve(notes);
    },
    door: {
      async read(file: string, eye: Eye): Promise<NoteText> {
        const notes = current ?? await ready.promise;
        if (eye.signal.aborted) throw new Refusal("cancelled", words("Canceled.", "已取消。"));
        return context.work.run({ lane: "now", signal: eye.signal }, turn => notes.read({ file }, turn));
      },
    },
  };
}

export function createAgentOperations(context: Context, registry: BlockRegistry, notes: NotesDoor) {
  return {
    async listKinds(input: ListInput): Promise<ListOutput> {
      await registry.ready();
      const workspace = registry.workspace();
      const lang = registry.language();
      const available = kindsFor(registry.kinds(), workspace);
      let chosen = available;
      if (input.kind) {
        const hit = findName(input.kind, available.map(k => ({ id: k.name, words: k.words, kind: k })));
        chosen = hit ? [hit.hit.kind] : [];
      }
      const listedKinds = chosen.slice(0, 100).map(kind => {
        const lines = Object.entries(linesOf(kind, workspace)).slice(0, blockLimits.lines).map(([name, line]) => ({
          name,
          takes: line.takes.says[lang].slice(0, 1_000),
          needed: line.needed === true,
          ...(line.without ? { without: line.without[lang].slice(0, 300) } : {}),
        }));
        return {
          name: kind.name,
          words: kind.words[lang].slice(0, 100),
          when: kind.when[lang].slice(0, 500),
          examples: kind.examples.slice(0, 20).map(ex => ex[lang].slice(0, blockLimits.characters)),
          lines,
        };
      });
      const listedActs = registry.allActs().slice(0, 100).map(act => {
        const inputs = Object.entries(linesFor(inputLines(act), workspace)).slice(0, blockLimits.lines).map(([name, line]) => ({
          name,
          words: line.words[lang].slice(0, 100),
          needed: line.needed === true,
        }));
        return {
          does: act.operation.id,
          says: act.operation.what[lang].slice(0, 500),
          inputs,
        };
      });
      return { kinds: listedKinds, acts: listedActs };
    },

    async checkBlocks(input: CheckInput, eye: Eye): Promise<CheckOutput> {
      await registry.ready();
      const lang = registry.language();
      const workspace = registry.workspace();

      if ("text" in input) {
        const note = input.file ? await notes.read(input.file, eye) : null;
        const tree = note ? parse(note.text) : null;
        const here = registry.here({ note: note?.path ?? null, archived: note ? archivedPath(note.path) : false, language: lang });
        const reading = read(input.text, registry.knows(workspace), false);
        const world = registry.worldFor({ tree, file: note?.path ?? null, since: note?.version ?? null, blockOffset: note ? note.text.length : 0, here });
        const placed = reading.kind ? place(reading, here, world) : null;
        const rawFindings = placed?.findings ?? reading.findings;
        const findings = reading.kind ? rawFindings : withOffModule(input.text, rawFindings, registry, workspace);
        return {
          blocks: [{
            kind: reading.kind?.name ?? null,
            title: reading.title.slice(0, blockLimits.characters),
            findings: formatFindings(findings, lang),
          }],
          ...(note ? { since: note.version } : {}),
        };
      }

      const note = await notes.read(input.file, eye);
      const tree = parse(note.text);
      const here = registry.here({ note: note.path, archived: archivedPath(note.path), language: lang });
      const blocks = componentBlocksOf(tree).slice(0, blockLimits.blocks).map(block => {
        const fence = blockFenceOf(block) ?? "orbit";
        const rawBody = blockBody(tree, block);
        const translated = fence === "orbit" ? { block: rawBody } : readOldBlock(fence, rawBody);
        const extra: Finding[] = block.closed ? [] : [{ line: 1, from: 0, to: 0, code: "line", level: "wrong", says: unclosedFence }];
        if (!translated) {
          const invalid: Finding = { line: 1, from: 0, to: rawBody.length, code: "value", level: "wrong", says: words("This old decision block has an invalid ID. Check its ID.", "这个旧决策块的编号格式无效，请检查编号。") };
          return { at: placeFor(tree, block), kind: "decision", title: "", findings: formatFindings([...extra, invalid], lang) };
        }
        const body = translated.block;
        const reading = read(body, registry.knows(workspace), false);
        const world = registry.worldFor({ tree, file: note.path, since: note.version, blockOffset: tree.locate(block).from, here });
        const placed = reading.kind ? place(reading, here, world) : null;
        const baseFindings = placed?.findings ?? reading.findings;
        const findings = [...extra, ...(reading.kind ? baseFindings : withOffModule(body, baseFindings, registry, workspace))];
        return {
          at: placeFor(tree, block),
          kind: reading.kind?.name ?? null,
          title: reading.title.slice(0, blockLimits.characters),
          findings: formatFindings(findings, lang),
        };
      });
      return { blocks, since: note.version };
    },

    async getBlock(input: GetInput, eye: Eye): Promise<GetOutput> {
      const rendered = await renderBlock(input, eye, registry, notes, context);
      return rendered.out;
    },

    toText: {
      async run(input: ToTextInput, turn: Eye & Speaker & { readonly key: string }): Promise<ToTextOutput> {
        const rendered = await renderBlock(input, turn, registry, notes, context);
        if (archivedPath(rendered.note.path)) throw new Refusal("archived", toText.refuses!.archived!);
        if (rendered.hasWrong) throw new Refusal("wrong", toText.refuses!.wrong!);
        const markdown = rendered.out.markdown;
        if (!markdown.trim()) throw new Refusal("empty", toText.refuses!.empty!);
        const mapPatchError = (error: unknown) => {
          if (error instanceof Refusal && (error.code === "gone" || error.code === "changed" || error.code === "unsure")) {
            return new Refusal(error.code, toText.refuses![error.code]!, error.detail);
          }
          return error;
        };
        let doc: Of<typeof getBlocks.output>;
        try {
          ({ out: doc } = await turn.call(getBlocks, {
            file: rendered.note.path,
            at: rendered.localPlace,
            since: input.since ?? rendered.note.version,
          }));
        } catch (error) {
          throw mapPatchError(error);
        }
        if (doc.version !== rendered.note.version) throw new Refusal("changed", toText.refuses!.changed!);
        const target = doc.blocks[0];
        if (!target) throw new Refusal("gone", toText.refuses!.gone!);
        const patchSince = input.since ?? rendered.note.version;
        const patchAt = input.since && input.since !== rendered.note.version ? rendered.localPlace : target.at;
        let written: Of<typeof patchNote.output>;
        try {
          ({ out: written } = await turn.call(patchNote, {
            file: rendered.note.path,
            since: patchSince,
            edits: [{ do: "replace", at: patchAt, text: markdown }],
            key: turn.key,
          }));
        } catch (error) {
          throw mapPatchError(error);
        }
        return {
          path: written.path,
          since: written.version,
          markdown,
          saved: written.saved,
          back: written.back,
        };
      },
    },
  };
}

async function renderBlock(
  input: GetInput,
  eye: Eye,
  registry: BlockRegistry,
  notes: NotesDoor,
  context: Context,
): Promise<{ readonly note: NoteText; readonly localPlace: Place; readonly hasWrong: boolean; readonly out: GetOutput }> {
  await registry.ready();
  const lang = registry.language();
  const workspace = registry.workspace();
  let note: NoteText;
  try {
    note = await notes.read(input.file, eye);
  } catch (error) {
    if (error instanceof Refusal && error.code === "no-note") throw new Refusal("no-note", noNote);
    throw error;
  }
  const tree = parse(note.text);
  const localPlace = input.at.slice(Math.max(0, input.at.indexOf("/"))) as Place;
  const found = findPlace(tree, localPlace, !input.since || input.since === note.version);
  if (found.state === "gone" || found.state === "unsure") throw new Refusal("gone", goneBlock);
  const block = found.at.blocks[0];
  if (!isComponentCode(block)) throw new Refusal("no-block", noBlock);

  const fence = blockFenceOf(block) ?? "orbit";
  const rawBody = blockBody(tree, block);
  const translated = fence === "orbit" ? { block: rawBody } : readOldBlock(fence, rawBody);
  if (!translated) {
    const invalid: Finding = { line: 1, from: 0, to: rawBody.length, code: "value", level: "wrong", says: words("This old decision block has an invalid ID. Check its ID.", "这个旧决策块的编号格式无效，请检查编号。") };
    return { note, localPlace, hasWrong: true, out: { kind: "decision", title: "", says: invalid.says[lang], markdown: "", since: note.version, findings: formatFindings([invalid], lang) } };
  }
  const body = translated.block;
  const extraNames = new Map<string, string>();
  const here = registry.here({ note: note.path, archived: archivedPath(note.path), language: lang, extraNameOf: key => extraNames.get(key) });
  const reading = read(body, registry.knows(workspace), false);
  const world = registry.worldFor({ tree, file: note.path, since: note.version, blockOffset: tree.locate(block).from, here });
  const placed = reading.kind ? place(reading, here, world) : null;
  if (placed?.target) extraNames.set(placed.target.table.at, placed.target.called);
  const rawFindings = placed?.findings ?? reading.findings;
  const findings = reading.kind ? rawFindings : withOffModule(body, rawFindings, registry, workspace);
  const wrong = findings.filter(one => one.level === "wrong");
  if (!reading.kind || !placed || wrong.length || !block.closed) {
    const allFindings = block.closed ? findings : [{ line: 1, from: 0, to: 0, code: "line" as const, level: "wrong" as const, says: unclosedFence }, ...findings];
    return {
      note,
      localPlace,
      hasWrong: true,
      out: {
        kind: reading.kind?.name ?? "",
        title: reading.title.slice(0, blockLimits.characters),
        says: allFindings[0]?.says[lang] ?? say(here, "Could not understand this block.", "无法识别这个块。"),
        markdown: "",
        since: note.version,
        findings: formatFindings(allFindings, lang),
      },
    };
  }

  const want = reading.kind.wants(placed.values, here);
  let answer: unknown = undefined;
  if (want.ask) {
    const ask = want.ask;
    const done = await context.work.run({ lane: "now", signal: eye.signal }, turn => turn.call(ask.read, ask.with));
    answer = done.out;
  }
  const headings = want.headings ? headingsOf(tree) : undefined;
  const shown = reading.kind.shows(
    placed.values,
    { answer, table: placed.table, ...(headings ? { headings } : {}), bound: placed.bound },
    here,
    reading.title,
  );
  return {
    note,
    localPlace,
    hasWrong: false,
    out: {
      kind: reading.kind.name,
      title: shown.title.slice(0, blockLimits.characters),
      says: shown.says.slice(0, 10_000),
      markdown: still(shown, here).slice(0, blockLimits.answer),
      since: note.version,
      findings: formatFindings(findings, lang),
    },
  };
}
