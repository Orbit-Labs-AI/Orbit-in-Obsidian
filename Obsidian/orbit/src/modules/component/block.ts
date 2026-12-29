import {
  toText,
  type Act, type BlockDraft, type BlockFrame, type BlockTarget, type Finding, type Here,
  type NoteHeading, type NotePlace, type Placed, type PressOutcome, type Reading, type ReadyAct, type Repair, type Shown, type Want,
} from "../../contracts/component.ts";
import { getBlocks, patchNote } from "../../contracts/docmodel.ts";
import { archivedPath } from "../../contracts/document.ts";
import { fields, type FieldsService } from "../../contracts/editor.ts";
import { Refusal, type Context, type Screen, type Stay, type Stop } from "../../kernel/index.ts";
import { fill } from "../../shared/block/bind.ts";
import { place } from "../../shared/block/place.ts";
import { read } from "../../shared/block/read.ts";
import { say } from "../../shared/block/say.ts";
import { repaired } from "../../shared/block/write.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { hash } from "../../shared/markdown/units.ts";
import { FileText } from "../../shared/markdown/text.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import { screens, type Host, type Screens } from "../../ui/host.ts";
import { confirm, h, mount, state, toast, type Child, type Life, type Words } from "../../ui/index.ts";
import { askKey, type Ask, type AskResult, type Questions } from "./ask.ts";
import { createFormSession } from "./draw/form.ts";
import { drawBlock } from "./draw/index.ts";
import { readOldBlock, type BlockFence } from "./old.ts";
import type { Presses } from "./press.ts";
import {
  blockBody, calledTable, headingsOf, locateBlockInTree, placeFor, tableAt, tableBlock, type BlockRegistry, type CodeBlock,
} from "./world.ts";
import { drawFailed, drawLoading, drawOffModule, drawWrong } from "./wrong.ts";

const MAX_HEIGHTS = 500;
const lastHeights = new Map<string, number>();

function rememberHeight(key: string, height: number): void {
  if (!(height > 0)) return;
  if (lastHeights.has(key)) lastHeights.delete(key);
  lastHeights.set(key, Math.round(height));
  if (lastHeights.size > MAX_HEIGHTS) {
    const oldest = lastHeights.keys().next().value;
    if (oldest !== undefined) lastHeights.delete(oldest);
  }
}

export type WatchNear = (element: HTMLElement, life: Life, tell: (near: boolean) => void) => Stop;

function defaultWatchNear(element: HTMLElement, life: Life, tell: (near: boolean) => void): Stop {
  const win = element.ownerDocument.defaultView;
  let current = false;
  const emit = (next: boolean) => {
    if (next === current) return;
    current = next;
    tell(next);
  };
  const checkRect = (): boolean => {
    if (!win) return true;
    const rect = element.getBoundingClientRect();
    const vh = win.innerHeight || 800;
    if (rect.width === 0 && rect.height === 0 && !element.isConnected) return false;
    return rect.bottom >= -vh && rect.top <= vh * 2;
  };
  if (checkRect()) emit(true);
  const stopSeen = life.seen(element, seen => {
    if (seen) emit(true);
    else emit(checkRect());
  });
  return () => stopSeen();
}

export interface BlockMountOptions {
  readonly text: string;
  readonly fence?: BlockFence;
  readonly screen: Screen & { readonly host?: Host };
  readonly stay: Stay;
  readonly context: Context;
  readonly registry: BlockRegistry;
  readonly questions: Questions;
  readonly presses: Pick<Presses, "drafts" | "press">;
  readonly watchNear?: WatchNear;
  readonly onDraw?: () => void;
  readonly onMount?: () => Stop;
}

interface NoteSnap {
  readonly path: string | null;
  readonly raw: string | null;
  readonly from: number | null;
  readonly to: number | null;
  readonly archived: boolean;
  readonly tree: MarkdownTree | null;
  readonly block: CodeBlock | null;
  readonly since: string | null;
}

function buildSnap(
  path: string | null,
  raw: string | null,
  around: { readonly from: number; readonly to: number } | null,
  archived: boolean,
  text: string,
  fence: BlockFence,
): NoteSnap {
  if (raw === null) {
    return { path, raw: null, from: null, to: null, archived, tree: null, block: null, since: null };
  }
  const normalized = new FileText(raw).text;
  const tree = parse(normalized);
  const block = locateBlockInTree(tree, text, around, fence);
  return {
    path,
    raw: normalized,
    from: around?.from ?? null,
    to: around?.to ?? null,
    archived,
    tree,
    block,
    since: hash(tree.text, 10),
  };
}

function relevantSignature(snap: NoteSnap, body: string, tableSource: Want["table"], wantsHeadings: boolean): string {
  const { path, tree, block, archived } = snap;
  if (!tree) return JSON.stringify([path, body, archived]);
  const offset = block ? tree.locate(block).from : tree.text.length;
  const describe = (tbl: ReturnType<typeof tableBlock>) => {
    if (!tbl) return null;
    const head = tbl.children[0];
    const cols = head ? head.children.map(c => tree.plainText(c)) : [];
    return [tree.source(tbl), calledTable(tree, tbl, cols, "en")];
  };
  const above = describe(tableBlock(tree, offset, { table: "above" }));
  const below = describe(tableBlock(tree, offset, { table: "below" }));
  const linked = tableSource && "link" in tableSource ? describe(tableBlock(tree, offset, tableSource)) : null;
  const headings = wantsHeadings ? headingsOf(tree) : null;
  return JSON.stringify([path, body, archived, above, below, linked, headings]);
}

/** The lines of the block, its table and all that stands between them. */
function stretch({ tree, block }: NoteSnap, table: Placed["target"]): string | null {
  if (!tree || !block) return null;
  const spans = [tree.locate(block)], found = table ? tableAt(tree, table.table.at) : null;
  if (table && !found) return null;
  if (found) spans.push(tree.locate(found));
  return tree.text.slice(Math.min(...spans.map(one => one.from)), Math.max(...spans.map(one => one.to)));
}

function lineSpan(text: string, line: number): { readonly from: number; readonly to: number } {
  const lines = text.split("\n");
  const clamped = Math.max(0, Math.min(line, Math.max(0, lines.length - 1)));
  let offset = 0;
  for (let i = 0; i < clamped; i += 1) offset += lines[i]!.length + 1;
  return { from: offset, to: offset + (lines[clamped]?.length ?? 0) };
}

const emptyDraft: BlockDraft = { id: null, values: {}, state: "typing" };

export function mountBlock(options: BlockMountOptions): void {
  const { text, fence = "orbit", screen, stay, context, registry, questions, presses, watchNear = defaultWatchNear, onDraw, onMount } = options;
  const uiScreens: Screens | null = context.has(screens) ? context.use(screens) : null;
  const fieldsService: FieldsService | null = context.has(fields) ? context.use(fields) : null;
  const host = screen.host ?? uiScreens?.host;
  if (!host) return;

  const rawBody = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const translated = fence === "orbit" ? { block: rawBody } : readOldBlock(fence, rawBody);
  const body = translated ? translated.block : "";
  const stands = screen.stands;
  const initialPath = stands?.path ?? uiScreens?.note.peek()?.path ?? null;
  const heightKey = `${initialPath ?? ""}\n${fence}\n${rawBody}`;

  mount(host, screen, stay, surface => {
    const { life, ground } = surface;
    const formSession = createFormSession();
    life.own(() => formSession.dispose());
    screen.el.classList.add("orbit-block");
    life.own(() => screen.el.classList.remove("orbit-block"));
    if (onMount) life.own(onMount());
    const near = state(false);
    const tick = state(0);
    const snap = state<NoteSnap>({ path: initialPath, raw: null, from: null, to: null, archived: stands ? stands.archived() : (initialPath ? archivedPath(initialPath) : false), tree: null, block: null, since: null });
    const askState = state<{ readonly key: string | null; readonly ready: boolean; readonly result: AskResult | null }>({ key: null, ready: true, result: null });
    const readyNow = state(false);
    let lastSig = "";
    let lastWantTable: Want["table"] = undefined;
    let lastWantHeadings = false;
    let stopAsk: Stop | null = null;
    let activeAskKey: string | null = null;
    let hasDrawnContent = false;
    let isForm = false;
    life.own(presses.drafts.heard(() => { if (isForm) tick.value += 1; }));

    const applyHeldHeight = (hold: boolean) => {
      const held = lastHeights.get(heightKey);
      screen.el.style.minBlockSize = hold && held ? `${held}px` : "";
    };

    const livePath = (): string | null => stands ? (stands.path || null) : (snap.peek().path ?? uiScreens?.note.peek()?.path ?? null);

    let watchedPath: string | null = null;
    let stopFileWatch: Stop | null = null;
    const watchPath = (path: string | null) => {
      if (path === watchedPath) return;
      stopFileWatch?.();
      stopFileWatch = null;
      watchedPath = path;
      if (path) {
        stopFileWatch = registry.onFileChange(path, () => {
          watchPath(livePath());
          if (near.peek()) void refreshSnap(false);
        });
      }
    };
    life.own(() => { stopFileWatch?.(); stopFileWatch = null; });

    const checkArchivedNow = (): boolean => {
      if (stands) return stands.archived();
      const p = livePath();
      return p ? archivedPath(p) : false;
    };

    /** The whole note, with the lines of the block in it. An embed draws a part of a note and knows only that part, so the part is looked up in its note. */
    const wholeNote = async (): Promise<ReturnType<NotePlace["around"]>> => {
      const part = stands?.around() ?? null, path = livePath(), text = part && path && uiScreens ? await uiScreens.notes.text(path) : null;
      if (!part || text === null) return part;
      const whole = new FileText(text).text, own = new FileText(part.text).text, at = whole === own ? -1 : whole.indexOf(own);
      if (at < 0) return part;
      const before = whole.slice(0, at).split("\n").length - 1;
      return { text: whole, from: part.from + before, to: part.to + before };
    };

    const refreshSnap = async (initial = false) => {
      if (life.ended) return;
      const path = livePath();
      watchPath(path);
      const archived = checkArchivedNow();
      if (stands) {
        const around = await wholeNote();
        if (life.ended) return;
        const next = buildSnap(path, around?.text ?? null, around ? { from: around.from, to: around.to } : null, archived, rawBody, fence);
        const sig = relevantSignature(next, rawBody, lastWantTable, lastWantHeadings);
        if (initial || sig !== lastSig) {
          lastSig = sig;
          snap.value = next;
        }
        return;
      }
      const raw = path && uiScreens ? await uiScreens.notes.text(path).catch(() => null) : null;
      if (life.ended) return;
      const next = buildSnap(path, raw, null, archived, rawBody, fence);
      const sig = relevantSignature(next, rawBody, lastWantTable, lastWantHeadings);
      if (initial || sig !== lastSig) {
        lastSig = sig;
        snap.value = next;
      }
    };

    void registry.ready().then(() => {
      if (life.ended) return;
      readyNow.value = true;
    });

    life.own(registry.onChange(() => { tick.value += 1; }));
    life.own(stay.rights(() => { tick.value += 1; }));
    watchPath(initialPath);

    life.own(watchNear(screen.el, life, isNear => {
      near.value = isNear;
      if (isNear) {
        void refreshSnap(lastSig === "");
      } else if (stopAsk) {
        stopAsk();
        stopAsk = null;
        activeAskKey = null;
      }
    }));

    life.own(life.size(screen.el, ({ height }) => {
      if (hasDrawnContent && height > 0) rememberHeight(heightKey, height);
    }));

    life.own(() => {
      stopAsk?.();
      stopAsk = null;
      activeAskKey = null;
      screen.el.style.minBlockSize = "";
    });

    const syncAsk = (ask: Ask | undefined) => {
      if (!near.peek() || !ask) {
        if (stopAsk) {
          stopAsk();
          stopAsk = null;
          activeAskKey = null;
        }
        if (askState.peek().key !== null || !askState.peek().ready) {
          askState.value = { key: null, ready: true, result: null };
        }
        return;
      }
      const key = askKey(ask);
      if (key === activeAskKey) return;
      stopAsk?.();
      activeAskKey = key;
      askState.value = { key, ready: false, result: null };
      stopAsk = questions.near(ask, result => {
        if (life.ended || activeAskKey !== key) return;
        askState.value = { key, ready: true, result };
      });
    };

    const sayToast = (says: string, undoAct?: (event: unknown) => Promise<unknown>) => {
      const words: Words = [says, says];
      toast(ground, {
        key: `component:${heightKey}:${says}`,
        text: words,
        ...(undoAct ? {
          action: {
            label: ["撤销", "Undo"],
            onPress: from => void undoAct(from.event).then(res => {
              if (res && typeof res === "object" && "says" in res && typeof (res as { says: unknown }).says === "string") {
                const s = (res as { says: string }).says;
                toast(ground, { key: `component:undo:${s}`, text: [s, s] });
              }
            }),
          },
        } : {}),
      });
    };

    /** One question before what can't be taken back or leaves the vault. Its button is the act itself. */
    const yesTo = (says: string, name: { readonly zh: string; readonly en: string } | undefined, event: Event) => new Promise<boolean>(resolve => {
      let yes = false;
      const label: Words = name ? [name.zh, name.en] : ["执行", "Do it"], at = event.currentTarget instanceof ground.win.peek().Element ? event.currentTarget : screen.el;
      const layer = confirm({ title: label, says: [says, says], tone: "main", act: { label, onPress: () => { yes = true; } } })({ at, ground, life, event });
      if (layer) layer.life.own(() => resolve(yes)); else resolve(false);
    });

    const onRepair = async (repair: Repair, _event: Event) => {
      const current = snap.peek();
      const path = livePath();
      if (!path || checkArchivedNow()) return;
      const nextBody = repaired(body, [repair]);
      try {
        const { out: doc } = await stay.call(getBlocks, { file: path });
        const wantedPlace = current.tree && current.block ? placeFor(current.tree, current.block) : null;
        const matchesBody = (b: typeof doc.blocks[number]) => {
          if (b.kind !== "code") return false;
          const lines = b.text.split(/\r\n?|\n/);
          const first = lines[0]?.trim() ?? "";
          if (!/^(`{3,}|~{3,})\s*orbit\b/i.test(first)) return false;
          const inner = (lines.length >= 2 ? lines.slice(1, -1) : lines.slice(1)).join("\n");
          return inner === body;
        };
        const target = (wantedPlace ? doc.blocks.find(b => b.at === wantedPlace && matchesBody(b)) : undefined) ?? doc.blocks.find(matchesBody);
        if (!target) {
          const lang = ground.host.language.peek();
          sayToast(lang === "zh" ? "这一块刚刚改过，什么也没有做，请再看一眼。" : "This block changed meanwhile. Nothing was written.");
          return;
        }
        const fenceLine = target.text.split(/\r\n?|\n/, 1)[0] ?? "```orbit";
        const fenceMatch = /^(`{3,}|~{3,})/.exec(fenceLine.trim());
        const closeFence = fenceMatch ? fenceMatch[1]! : "```";
        const replacement = `${fenceLine}\n${nextBody}\n${closeFence}`;
        const { out: written } = await stay.call(patchNote, {
          file: path,
          since: doc.version,
          edits: [{ do: "replace", at: target.at, text: replacement }],
        });
        const lang = ground.host.language.peek();
        const msg = lang === "zh" ? "已按建议修改。" : "Updated as suggested.";
        sayToast(msg, written.back.length ? async () => {
          await stay.call(patchNote, { file: path, since: written.version, edits: written.back });
          return { says: lang === "zh" ? "已撤销修改。" : "Change undone." };
        } : undefined);
      } catch (error) {
        const lang = ground.host.language.peek();
        const msg = error instanceof Refusal ? error.says[lang] : (lang === "zh" ? "未能修改这一块。" : "Could not update this block.");
        sayToast(msg);
      }
    };

    return (): Child => {
      tick.value;
      const lang = ground.host.language.value;
      const isNear = near.value;
      const currentSnap = snap.value;
      const isReady = readyNow.value;

      if (!isNear) {
        hasDrawnContent = false;
        applyHeldHeight(true);
        return null;
      }
      if (!isReady) {
        hasDrawnContent = false;
        applyHeldHeight(true);
        return drawLoading();
      }

      const archivedNow = checkArchivedNow();
      const currentPath = livePath() ?? currentSnap.path;
      const workspace = registry.workspace();
      const extraNames = new Map<string, string>();
      const here: Here = registry.here({
        note: currentPath,
        archived: archivedNow,
        language: lang,
        extraNameOf: key => extraNames.get(key),
      });

      if (!translated) {
        syncAsk(undefined);
        hasDrawnContent = true;
        applyHeldHeight(false);
        onDraw?.();
        return drawWrong({
          source: rawBody,
          findings: [{
            line: 1, from: 0, to: rawBody.length, code: "value", level: "wrong",
            says: { zh: "这个旧决策块里的编号格式不对，请检查 id。", en: "This old decision block has an invalid ID. Check its id." },
          }],
          here,
        });
      }

      const reading: Reading = read(body, registry.knows(workspace), false);
      if (!reading.kind) {
        syncAsk(undefined);
        const firstLine = body.split(/\r\n?|\n/, 1)[0] ?? "";
        const off = registry.offKind(firstLine, workspace);
        hasDrawnContent = true;
        applyHeldHeight(false);
        onDraw?.();
        if (off) return drawOffModule(off, stay, screen);
        return drawWrong({
          source: rawBody,
          findings: reading.findings,
          here,
          ...(fence === "orbit" && currentSnap.path && !archivedNow ? { onRepair } : {}),
        });
      }

      const offset = currentSnap.tree && currentSnap.block ? currentSnap.tree.locate(currentSnap.block).from : (currentSnap.tree?.text.length ?? 0);
      const world = registry.worldFor({
        tree: currentSnap.tree,
        file: currentSnap.path,
        since: currentSnap.since,
        blockOffset: offset,
        here,
      });
      let placed: Placed;
      try {
        placed = place(reading, here, world);
      } catch (error) {
        syncAsk(undefined);
        host.report(error);
        hasDrawnContent = true;
        applyHeldHeight(false);
        onDraw?.();
        return drawFailed(error, here, () => { tick.value += 1; });
      }
      if (placed.target) extraNames.set(placed.target.table.at, placed.target.called);

      const wrong = placed.findings.filter(one => one.level === "wrong");
      if (wrong.length) {
        syncAsk(undefined);
        hasDrawnContent = true;
        applyHeldHeight(false);
        onDraw?.();
        return drawWrong({
          source: rawBody,
          findings: placed.findings,
          here,
          ...(fence === "orbit" && currentSnap.path && !archivedNow ? { onRepair } : {}),
        });
      }

      let want: Want;
      try {
        want = reading.kind.wants(placed.values, here);
      } catch (error) {
        syncAsk(undefined);
        host.report(error);
        hasDrawnContent = true;
        applyHeldHeight(false);
        onDraw?.();
        return drawFailed(error, here, () => { tick.value += 1; });
      }

      lastWantTable = want.table;
      lastWantHeadings = want.headings === true;
      syncAsk(want.ask);

      const asked = askState.value;
      if (want.ask) {
        const wantedKey = askKey(want.ask);
        if (asked.key !== wantedKey || !asked.ready || !asked.result) {
          hasDrawnContent = false;
          applyHeldHeight(true);
          return drawLoading();
        }
        if (!asked.result.ok) {
          hasDrawnContent = true;
          applyHeldHeight(false);
          onDraw?.();
          return drawFailed(asked.result.error, here, () => {
            stopAsk?.();
            stopAsk = null;
            activeAskKey = null;
            tick.value += 1;
          });
        }
      }

      const headings: readonly NoteHeading[] | undefined = want.headings && currentSnap.tree ? headingsOf(currentSnap.tree) : undefined;
      let shown: Shown;
      try {
        shown = reading.kind.shows(
          placed.values,
          {
            answer: want.ask ? asked.result?.ok ? asked.result.answer : undefined : undefined,
            table: placed.table,
            ...(headings ? { headings } : {}),
            bound: placed.bound,
          },
          here,
          reading.title,
        );
      } catch (error) {
        host.report(error);
        hasDrawnContent = true;
        applyHeldHeight(false);
        onDraw?.();
        return drawFailed(error, here, () => { tick.value += 1; });
      }

      const blockPlace = currentSnap.tree && currentSnap.block ? placeFor(currentSnap.tree, currentSnap.block) : "";
      const target: BlockTarget = {
        file: currentSnap.path ?? "",
        since: currentSnap.since ?? "",
        at: blockPlace,
        text: rawBody,
      };

      const placedNow = async (): Promise<Placed | null> => {
        const around = await wholeNote();
        if (checkArchivedNow() !== archivedNow) return null;
        if (!around) return placed;
        const now = buildSnap(livePath(), around.text, { from: around.from, to: around.to }, archivedNow, rawBody, fence);
        if (!now.tree || !now.block || blockBody(now.tree, now.block) !== rawBody) return null;
        const again = place(reading, here, registry.worldFor({ tree: now.tree, file: now.path, since: now.since, blockOffset: now.tree.locate(now.block).from, here }));
        return again.target?.called === placed.target?.called && stretch(now, again.target) === stretch(currentSnap, placed.target) ? again : null;
      };

      const { path: note } = currentSnap, { bound, target: table } = placed;
      /** In a card of a canvas the lines of the block are all the text there is. */
      const noteTree = currentSnap.tree ?? parse(`\`\`\`orbit\n${body}\n\`\`\``), ownBlock = currentSnap.tree ? currentSnap.block : [...noteTree.blocks()][0];
      const form = bound?.asked.length && note && ownBlock
        ? presses.drafts.at(screen.el, { note, tree: noteTree, block: ownBlock, table: table?.table.at ?? null, bound })
        : null;
      isForm = form !== null;
      const nameOf = (key: string) => table && key === table.table.at ? table.called : here.nameOf(key);

      const frame: BlockFrame = {
        here,
        draft: form?.draft ?? emptyDraft,
        keep: values => form?.keep(values),
        drop: id => {
          void form?.drop(id).then(back => {
            if (back) sayToast(say(here, "The words were cleared.", "已清掉这些内容。"), async () => { await back(); });
          });
        },
        ready(act: Act): ReadyAct {
          const op = registry.operation(act.does);
          const says = placed.bound && act === placed.bound.act
            ? placed.bound.says
            : op && "says" in op && typeof op.says === "function"
              ? op.says(act.with, lang, nameOf)
              : op?.name[lang] ?? act.does;
          let blocked: string | undefined;
          if (archivedNow) {
            blocked = say(here, "This note is archived and cannot be changed.", "这篇笔记已归档，不能操作。");
          } else if (!op) {
            blocked = say(here, "This action is not available here.", "这里现在不能执行这个操作。");
          } else {
            const may = stay.may(op, act.with);
            if (!may.yes) blocked = may.says[lang];
          }
          return { ...act, on: target, says, ...(blocked ? { blocked } : {}) };
        },
        async run(readyAct: ReadyAct, event: Event, typed?: Readonly<Record<string, string>>): Promise<PressOutcome> {
          const archivedAtPress = checkArchivedNow();
          if (archivedAtPress !== archivedNow) {
            void refreshSnap(true);
            return {
              done: false,
              why: "stale",
              says: archivedAtPress
                ? say(here, "This note was archived meanwhile. Nothing was done.", "这篇笔记刚刚被归档，什么也没有做。")
                : say(here, "This note changed meanwhile. Try again.", "这篇笔记刚刚变过，请再试一次。"),
            };
          }
          if (readyAct.blocked) {
            return { done: false, why: "not-allowed", says: readyAct.blocked };
          }
          const press = stands?.pressed(event), now = await placedNow();
          if (!now) {
            void refreshSnap(true);
            return { done: false, why: "stale", says: say(here, "This block has just changed. Nothing was done; look at it again.", "这一块刚刚改过，什么也没有做，请再看一眼。") };
          }
          const noteAct = registry.act(readyAct.does), isBound = now.bound && readyAct.with === placed.bound?.act.with;
          let act: ReadyAct = isBound ? { ...readyAct, ...now.bound.act } : readyAct;
          if (typed && noteAct && now.bound) {
            const filled = fill(noteAct, now.bound, typed, here), { operation } = noteAct;
            if ("wrong" in filled) return { done: false, why: "failed", says: filled.wrong };
            act = { ...readyAct, ...filled, says: "says" in operation && operation.says ? operation.says(filled.with, lang, key => key === now.target?.table.at ? now.target.called : here.nameOf(key)) : readyAct.says };
          }
          return presses.press(act, press, form && typed ? { at: form, typed } : null, {
            stands: async () => await placedNow() !== null,
            look: (_, plan) => yesTo(plan.says[lang], registry.operation(act.does)?.name, event),
          });
        },
        go(act: Act, _event: Event) {
          const op = registry.operation(act.does);
          if (!op || op.does !== "read") return;
          void Promise.resolve(stay.call(op, act.with)).catch((error: unknown) => {
            const msg = error instanceof Refusal ? error.says[lang] : say(here, "Could not open it.", "没能打开。");
            sayToast(msg);
          });
        },
        jump(line: number) {
          if (!uiScreens || !currentSnap.path || !currentSnap.raw) return;
          void uiScreens.notes.show(currentSnap.path, lineSpan(currentSnap.raw, line));
        },
      };

      const onToText = currentSnap.path && !archivedNow && blockPlace
        ? async () => {
          const path = livePath();
          if (!path || checkArchivedNow()) {
            void refreshSnap(true);
            sayToast(say(here, "This note is archived and cannot be changed.", "这篇笔记已归档，不能修改。"));
            return;
          }
          if (!(await placedNow())) {
            void refreshSnap(true);
            sayToast(say(here, "This block has just changed. Nothing was done; look at it again.", "这一块刚刚改过，什么也没有做，请再看一眼。"));
            return;
          }
          try {
            const { out: written } = await stay.call(toText, { file: path, at: blockPlace, ...(currentSnap.since ? { since: currentSnap.since } : {}) });
            sayToast(
              say(here, "Turned into plain text.", "已转成文字。"),
              written.back.length ? async () => {
                await stay.call(patchNote, { file: written.path, since: written.since, edits: [...written.back] });
                return { says: say(here, "Interactive block restored.", "已恢复为交互块。") };
              } : undefined,
            );
          } catch (error) {
            sayToast(error instanceof Refusal ? error.says[lang] : say(here, "Could not turn this block into text.", "未能将这一块转成文字。"));
          }
        }
        : undefined;

      hasDrawnContent = true;
      applyHeldHeight(false);
      onDraw?.();
      return drawBlock({
        shown,
        frame,
        findings: placed.findings,
        placeKey: heightKey,
        ...(fence === "orbit" && currentSnap.path && !archivedNow ? { onRepair } : {}),
        ...(onToText ? { onToText } : {}),
        onOutcome: sayToast,
        fieldsService,
        formSession,
      });
    };
  });
}
