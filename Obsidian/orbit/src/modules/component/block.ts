import {
  type Act, type BlockDraft, type BlockFrame, type BlockTarget, type DraftKey, type Finding, type Here,
  type NoteHeading, type NotePlace, type NotePress, type Placed, type PressAct, type PressHands,
  type PressOutcome, type Reading, type ReadyAct, type Repair, type Shown, type Want,
} from "../../contracts/component.ts";
import { getBlocks, patchNote } from "../../contracts/docmodel.ts";
import { archivedPath } from "../../contracts/document.ts";
import { Refusal, undo, type Context, type Screen, type Stay, type Stop } from "../../kernel/index.ts";
import { fill } from "../../shared/block/bind.ts";
import { place } from "../../shared/block/place.ts";
import { read } from "../../shared/block/read.ts";
import { say } from "../../shared/block/say.ts";
import { still } from "../../shared/block/still.ts";
import { blockMenu } from "./menu.ts";
import { repaired } from "../../shared/block/write.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { hash } from "../../shared/markdown/units.ts";
import { FileText } from "../../shared/markdown/text.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import { screens, type Host, type Screens } from "../../ui/host.ts";
import { h, mount, state, toast, type Child, type Life, type Words } from "../../ui/index.ts";
import { askKey, type Ask, type AskResult, type Questions } from "./ask.ts";
import { drawBlock } from "./draw/index.ts";
import {
  blockBody, calledTable, headingsOf, locateBlockInTree, placeFor, tableBlock, type BlockRegistry, type CodeBlock,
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
  readonly screen: Screen & { readonly host?: Host };
  readonly stay: Stay;
  readonly context: Context;
  readonly registry: BlockRegistry;
  readonly questions: Questions;
  readonly pressAct?: PressAct;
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
): NoteSnap {
  if (raw === null) {
    return { path, raw: null, from: null, to: null, archived, tree: null, block: null, since: null };
  }
  const normalized = new FileText(raw).text;
  const tree = parse(normalized);
  const block = locateBlockInTree(tree, text, around);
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
  const { tree, block, archived } = snap;
  if (!tree) return JSON.stringify([body, archived]);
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
  return JSON.stringify([body, archived, above, below, linked, headings]);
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
  const { text, screen, stay, context, registry, questions, pressAct, watchNear = defaultWatchNear, onDraw, onMount } = options;
  const uiScreens: Screens | null = context.has(screens) ? context.use(screens) : null;
  const host = screen.host ?? uiScreens?.host;
  if (!host) return;

  const body = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const stands = screen.stands;
  const initialPath = stands?.path ?? uiScreens?.note.peek()?.path ?? null;
  const heightKey = `${initialPath ?? ""}\n${body}`;

  mount(host, screen, stay, surface => {
    const { life, ground } = surface;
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

    const refreshSnap = async (initial = false) => {
      if (life.ended) return;
      const path = livePath();
      watchPath(path);
      const archived = checkArchivedNow();
      if (stands) {
        const around = stands.around();
        const next = buildSnap(path, around?.text ?? null, around ? { from: around.from, to: around.to } : null, archived, body);
        const sig = relevantSignature(next, body, lastWantTable, lastWantHeadings);
        if (initial || sig !== lastSig) {
          lastSig = sig;
          snap.value = next;
        }
        return;
      }
      const raw = path && uiScreens ? await uiScreens.notes.text(path).catch(() => null) : null;
      if (life.ended) return;
      const next = buildSnap(path, raw, null, archived, body);
      const sig = relevantSignature(next, body, lastWantTable, lastWantHeadings);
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

    const actions = uiScreens && blockMenu(screen.el, ground, life, uiScreens);
    const replace = async (nextBody: string, plain: BlockTarget | null) => {
      const current = snap.peek();
      const path = livePath();
      if (!path || checkArchivedNow()) return;
      if (plain && (path !== plain.file || plain.since !== current.since || !nextBody.trim())) return;
      try {
        const wantedPlace = current.tree && current.block ? placeFor(current.tree, current.block) : null;
        const { out: doc } = await stay.call(getBlocks, { file: path, ...(wantedPlace ? { at: wantedPlace } : {}) });
        const matchesBody = (b: typeof doc.blocks[number]) => {
          if (b.kind !== "code") return false;
          const lines = b.text.split(/\r\n?|\n/);
          const first = lines[0]?.trim() ?? "";
          if (!/^(`{3,}|~{3,})\s*orbit\b/i.test(first)) return false;
          const inner = (lines.length >= 2 ? lines.slice(1, -1) : lines.slice(1)).join("\n");
          return inner === body;
        };
        const matches = doc.blocks.filter(b => (!wantedPlace || b.at === wantedPlace) && matchesBody(b));
        const target = matches.length === 1 ? matches[0] : null;
        if (!target || (plain && (plain.at !== target.at || plain.since !== doc.version.split("~")[0]))) {
          const lang = ground.host.language.peek();
          sayToast(lang === "zh" ? "这一块刚刚改过，什么也没有做，请再看一眼。" : "This block changed meanwhile. Nothing was written.");
          return;
        }
        const fenceLine = target.text.split(/\r\n?|\n/, 1)[0] ?? "```orbit";
        const fenceMatch = /^(`{3,}|~{3,})/.exec(fenceLine.trim());
        const closeFence = fenceMatch ? fenceMatch[1]! : "```";
        const replacement = plain ? nextBody : `${fenceLine}\n${nextBody}\n${closeFence}`;
        const { out: written } = await stay.call(patchNote, {
          file: path,
          since: doc.version,
          edits: [{ do: "replace", at: target.at, text: replacement }],
        });
        const lang = ground.host.language.peek();
        const msg = plain ? (lang === "zh" ? "已转成文字。" : "Turned into text.") : (lang === "zh" ? "已按建议修改。" : "Updated as suggested.");
        sayToast(msg, written.back.length ? async () => {
          const undoStay = uiScreens?.stay(context.signal) ?? stay;
          await undoStay.call(patchNote, { file: path, since: written.version, edits: written.back });
          return { says: lang === "zh" ? "已撤销修改。" : "Change undone." };
        } : undefined);
      } catch (error) {
        const lang = ground.host.language.peek();
        const msg = error instanceof Refusal ? error.says[lang] : (lang === "zh" ? "未能修改这一块。" : "Could not update this block.");
        sayToast(msg);
      }
    };

    const onRepair = (repair: Repair) => replace(repaired(body, [repair]), null);
    return (): Child => {
      actions?.();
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
          source: body,
          findings: reading.findings,
          here,
          ...(currentSnap.path && !archivedNow ? { onRepair } : {}),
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
          source: body,
          findings: placed.findings,
          here,
          ...(currentSnap.path && !archivedNow ? { onRepair } : {}),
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
        text: body,
      };

      const frame: BlockFrame = {
        here,
        draft: emptyDraft,
        keep() {},
        drop() {},
        ready(act: Act): ReadyAct {
          const op = registry.operation(act.does);
          const says = placed.bound && act === placed.bound.act
            ? placed.bound.says
            : op && "says" in op && typeof op.says === "function"
              ? op.says(act.with, lang, here.nameOf)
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
          let resolvedAct: ReadyAct = readyAct;
          if (typed && placed.bound) {
            const noteAct = registry.act(readyAct.does);
            if (noteAct) {
              const filled = fill(noteAct, placed.bound, typed, here);
              if ("wrong" in filled) return { done: false, why: "failed", says: filled.wrong };
              resolvedAct = { ...readyAct, with: filled.with, ...(filled.agent ? { agent: true } : {}) };
            }
          }
          const notePress: NotePress | undefined = stands?.pressed(event);
          if (pressAct) {
            const hands: PressHands = {
              stay,
              stands: async on => {
                if (checkArchivedNow() !== archivedNow) return false;
                if (!stands) return on.text === body;
                const around = stands.around();
                if (!around) return on.text === body;
                const freshTree = parse(new FileText(around.text).text);
                const freshBlock = locateBlockInTree(freshTree, on.text, { from: around.from, to: around.to });
                return freshBlock !== null && blockBody(freshTree, freshBlock) === on.text;
              },
              look: async () => true,
            };
            return pressAct(resolvedAct, notePress, frame.draft.id as DraftKey | null, hands);
          }
          const op = registry.operation(resolvedAct.does);
          if (!op) return { done: false, why: "not-allowed", says: say(here, "This action is not available.", "这个操作现在不可用。") };
          if (op.does !== "read" && !notePress) {
            return { done: false, why: "person-only", says: say(here, "Only a person pressing in the note can do this.", "只有本人在笔记中点击才能执行。") };
          }
          try {
            const caller = notePress ? notePress.by : stay;
            const done = await caller.call(op, resolvedAct.with, {
              ...(notePress ? { press: notePress.press } : {}),
              ...(resolvedAct.expect ? { expect: [resolvedAct.expect] } : {}),
            });
            const actId = done.act;
            return {
              done: true,
              says: resolvedAct.says || op.name[lang],
              ...(actId ? {
                undo: async (_event?: unknown): Promise<PressOutcome> => {
                  try {
                    await stay.call(undo, { act: actId });
                    return { done: true, says: say(here, "Undone.", "已撤销。") };
                  } catch (err) {
                    return { done: false, why: "failed", says: err instanceof Refusal ? err.says[lang] : say(here, "Could not undo.", "未能撤销。") };
                  }
                },
              } : {}),
            };
          } catch (error) {
            const why = error instanceof Refusal && error.code === "changed" ? "stale"
              : error instanceof Refusal && error.code === "person-only" ? "person-only"
              : error instanceof Refusal && (error.code === "not-allowed" || error.code === "forbidden") ? "not-allowed"
              : "failed";
            return {
              done: false,
              why,
              says: error instanceof Refusal ? error.says[lang] : say(here, "That did not work.", "没有完成。"),
            };
          }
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

      hasDrawnContent = true;
      applyHeldHeight(false);
      onDraw?.();
      const view = drawBlock({
        shown,
        frame,
        findings: placed.findings,
        placeKey: heightKey,
        ...(currentSnap.path && !archivedNow ? { onRepair } : {}),
        onOutcome: sayToast,
      });
      return target.file && blockPlace && !archivedNow && stands && actions
        ? [actions(target, () => replace(still(shown, here), target)), view] : view;
    };
  });
}
