import type { AnchorKey, PassageRow, Place, SeenRow, Span, Target, Version } from "../../contracts/anchor.ts";
import { spanOf } from "../../shared/markdown/place.ts";
import type { Block, Change, MarkdownTree } from "../../shared/markdown/tree.ts";
import { agree, isLandmark, isTelling, isUnit, keyOf, rivalOf, sketchOf, SLOTS, unitsOf, wholeOf } from "../../shared/markdown/units.ts";
import type { EngineStanding } from "./rules.ts";

const MAX_DIFF_ROOTS = 64;

export interface TreeDiff {
  readonly prev: MarkdownTree;
  readonly next: MarkdownTree;
  readonly change: Change;
  readonly head: number;
  readonly prevTail: number;
  readonly nextTail: number;
  readonly rootDelta: number;
  readonly charDelta: number;
  readonly largeDiff: boolean;
  readonly marksChanged: boolean;
  readonly changedKeys: ReadonlySet<string>;
  readonly removedSketches: readonly { readonly group: string; readonly sketch: string }[];
  readonly addedSketches: readonly { readonly group: string; readonly sketch: string }[];
}

interface SingleBlockMeta {
  readonly rootIndex: number;
  readonly rootBlock: Block;
  readonly blockKey: string;
  readonly blockWhole: string;
  readonly blockText: string;
  readonly span: Span;
  readonly hasMarks: boolean;
  readonly beforeRoot: number;
  readonly afterRoot: number;
  readonly beforeLandmarkKey: string | null;
  readonly afterLandmarkKey: string | null;
  readonly betweenKeys: readonly string[];
  readonly sketchGroup: string;
  readonly sketch: string;
  readonly rival: number;
}

export interface CachedPassage {
  readonly rowRevision: string;
  readonly seenRevision: string | null;
  readonly followedTag: string | null;
  readonly targetFresh: boolean;
  readonly standing: EngineStanding;
  readonly target: Target | null;
  readonly singleBlock: SingleBlockMeta | null;
}

export interface FileResolutionCache {
  readonly snapshot: { readonly version: Version; readonly tree: MarkdownTree };
  readonly entries: Map<AnchorKey, CachedPassage>;
  readonly prev?: {
    readonly snapshot: { readonly version: Version; readonly tree: MarkdownTree };
    readonly entries: ReadonlyMap<AnchorKey, CachedPassage>;
  };
}

const rootIndexMapCache = new WeakMap<MarkdownTree, ReadonlyMap<Block, number>>();
function rootIndicesOf(tree: MarkdownTree): ReadonlyMap<Block, number> {
  let map = rootIndexMapCache.get(tree);
  if (!map) {
    const built = new Map<Block, number>();
    tree.roots.forEach((root, i) => built.set(root, i));
    rootIndexMapCache.set(tree, (map = built));
  }
  return map;
}

function rootOf(tree: MarkdownTree, block: Block): Block {
  let cur = block;
  for (let parent = tree.locate(cur).parent; parent; parent = tree.locate(cur).parent) cur = parent;
  return cur;
}

const groupOf = (block: Block): string => (block.kind === "item" && block.checkbox !== null ? "box" : block.kind);

function collectUnits(tree: MarkdownTree, root: Block, out: Block[]): void {
  if (isUnit(tree, root)) out.push(root);
  for (const child of root.children) collectUnits(tree, child, out);
}

export function minimalChange(before: string, after: string): Change | null {
  if (before === after) return null;
  let prefix = 0;
  const maxPrefix = Math.min(before.length, after.length);
  while (prefix < maxPrefix && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix += 1;
  let beforeEnd = before.length, afterEnd = after.length;
  while (beforeEnd > prefix && afterEnd > prefix && before.charCodeAt(beforeEnd - 1) === after.charCodeAt(afterEnd - 1)) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }
  return { from: prefix, to: beforeEnd, insert: after.slice(prefix, afterEnd) };
}

export function diffTrees(prev: MarkdownTree, next: MarkdownTree, change: Change): TreeDiff {
  const prevRoots = prev.roots, nextRoots = next.roots, minLen = Math.min(prevRoots.length, nextRoots.length);
  let head = 0;
  while (head < minLen && prevRoots[head] === nextRoots[head]) head += 1;
  let prevTail = prevRoots.length, nextTail = nextRoots.length;
  while (prevTail > head && nextTail > head && prevRoots[prevTail - 1] === nextRoots[nextTail - 1]) { prevTail -= 1; nextTail -= 1; }

  const changedKeys = new Set<string>();
  const removedSketches: { readonly group: string; readonly sketch: string }[] = [];
  const addedSketches: { readonly group: string; readonly sketch: string }[] = [];
  let marksChanged = false;
  const largeDiff = (prevTail - head) + (nextTail - head) > MAX_DIFF_ROOTS;

  if (!largeDiff) {
    const scanSide = (tree: MarkdownTree, roots: readonly Block[], from: number, to: number, sketches: { readonly group: string; readonly sketch: string }[]) => {
      const units: Block[] = [];
      const checkMarks = (b: Block) => {
        if (marksChanged) return;
        if (tree.marks(b).length > 0) { marksChanged = true; return; }
        for (const c of b.children) checkMarks(c);
      };
      for (let i = from; i < to; i += 1) {
        checkMarks(roots[i]!);
        collectUnits(tree, roots[i]!, units);
      }
      for (const b of units) {
        changedKeys.add(keyOf(tree, b));
        changedKeys.add(wholeOf(tree, b));
        const sketch = sketchOf(tree, b);
        if (sketch.length === SLOTS) sketches.push({ group: groupOf(b), sketch });
      }
    };
    scanSide(prev, prevRoots, head, prevTail, removedSketches);
    scanSide(next, nextRoots, head, nextTail, addedSketches);
  }

  return {
    prev, next, change, head, prevTail, nextTail,
    rootDelta: nextTail - prevTail, charDelta: next.text.length - prev.text.length,
    largeDiff, marksChanged, changedKeys, removedSketches, addedSketches,
  };
}

export function buildCachedPassage(
  tree: MarkdownTree,
  row: PassageRow,
  seenRow: SeenRow | undefined,
  followedTag: string | null,
  standing: EngineStanding,
  target: Target | null,
): CachedPassage {
  const base = { rowRevision: row.$.revision, seenRevision: seenRow?.$.revision ?? null, followedTag, targetFresh: true, standing, target };
  if (standing.is !== "here" || !standing.at || standing.at.section || standing.at.blocks.length !== 1 || row.$.open.length > 0) {
    return { ...base, singleBlock: null };
  }
  const block = standing.at.blocks[0], units = unitsOf(tree), unit = units.of.get(block);
  if (!unit) return { ...base, singleBlock: null };
  const roots = rootIndicesOf(tree), rootBlock = rootOf(tree, block), rootIndex = roots.get(rootBlock);
  if (rootIndex === undefined) return { ...base, singleBlock: null };

  const loc = tree.locate(block), betweenKeys: string[] = [];
  let beforeRoot = -1, beforeLandmarkKey: string | null = null;
  for (let i = unit.index - 1; i >= 0; i -= 1) {
    const u = units.all[i]!;
    if (isLandmark(units, u)) { beforeRoot = roots.get(rootOf(tree, u.block)) ?? -1; beforeLandmarkKey = u.key; break; }
    betweenKeys.push(u.key);
  }
  let afterRoot = tree.roots.length, afterLandmarkKey: string | null = null;
  for (let i = unit.index + 1; i < units.all.length; i += 1) {
    const u = units.all[i]!;
    if (isLandmark(units, u)) { afterRoot = roots.get(rootOf(tree, u.block)) ?? tree.roots.length; afterLandmarkKey = u.key; break; }
    betweenKeys.push(u.key);
  }
  const hasMarks = tree.marks(block).length > 0;
  const sketch = isTelling(tree, block) ? sketchOf(tree, block) : "";
  const rival = target && !hasMarks && sketch.length === SLOTS ? rivalOf(tree, unit, sketch) : 0;

  return {
    ...base,
    singleBlock: {
      rootIndex, rootBlock, blockKey: unit.key, blockWhole: wholeOf(tree, block),
      blockText: tree.text.slice(loc.from, loc.to), span: spanOf(tree, standing.at), hasMarks,
      beforeRoot, afterRoot, beforeLandmarkKey, afterLandmarkKey, betweenKeys, sketchGroup: groupOf(block), sketch, rival,
    },
  };
}

export function carryOverPassage(
  cached: CachedPassage,
  diff: TreeDiff,
  nextVersion: Version,
  row: PassageRow,
  seenRow: SeenRow | undefined,
  followedTag: string | null,
  requireTargetExact: boolean,
): CachedPassage | null {
  if (diff.largeDiff || row.$.open.length > 0 || cached.rowRevision !== row.$.revision
    || cached.seenRevision !== (seenRow?.$.revision ?? null) || cached.followedTag !== followedTag
    || (requireTargetExact && !cached.targetFresh)) return null;
  const info = cached.singleBlock;
  if (!info || cached.standing.is !== "here" || !cached.standing.at) return null;

  const beforeEdit = info.rootIndex < diff.head, afterEdit = info.rootIndex >= diff.prevTail;
  if (!beforeEdit && !afterEdit) return null;
  const newRootIndex = beforeEdit ? info.rootIndex : info.rootIndex + diff.rootDelta;
  if (diff.next.roots[newRootIndex] !== info.rootBlock) return null;
  if (diff.changedKeys.has(info.blockKey) || diff.changedKeys.has(info.blockWhole)) return null;
  if (info.hasMarks && diff.marksChanged) return null;

  const len = info.blockText.length;
  if (len > 0) {
    if (diff.prev.text.slice(Math.max(0, diff.change.from - len + 1), Math.min(diff.prev.text.length, diff.change.to + len - 1)).includes(info.blockText)) return null;
    if (diff.next.text.slice(Math.max(0, diff.change.from - len + 1), Math.min(diff.next.text.length, diff.change.from + diff.change.insert.length + len - 1)).includes(info.blockText)) return null;
  }

  let newBeforeRoot = info.beforeRoot, newAfterRoot = info.afterRoot;
  if (requireTargetExact && cached.target) {
    if (beforeEdit ? info.afterRoot >= diff.head : info.beforeRoot < diff.prevTail) return null;
    if (afterEdit) { newBeforeRoot += diff.rootDelta; newAfterRoot += diff.rootDelta; }
    if ((info.beforeLandmarkKey && diff.changedKeys.has(info.beforeLandmarkKey))
      || (info.afterLandmarkKey && diff.changedKeys.has(info.afterLandmarkKey))
      || info.betweenKeys.some(k => diff.changedKeys.has(k))) return null;
    if (!info.hasMarks && info.sketch.length === SLOTS) {
      if (diff.removedSketches.some(r => r.group === info.sketchGroup && info.rival > 0 && agree(info.sketch, r.sketch) >= info.rival)) return null;
      if (diff.addedSketches.some(a => a.group === info.sketchGroup && agree(info.sketch, a.sketch) > info.rival)) return null;
    }
  } else if (afterEdit) {
    newBeforeRoot = info.beforeRoot >= diff.prevTail ? info.beforeRoot + diff.rootDelta : -1;
    newAfterRoot = info.afterRoot + diff.rootDelta;
  } else {
    newAfterRoot = info.afterRoot < diff.head ? info.afterRoot : info.afterRoot >= diff.prevTail ? info.afterRoot + diff.rootDelta : diff.next.roots.length;
  }

  const shift = beforeEdit ? 0 : diff.charDelta;
  const shiftedSpan: Span = { from: info.span.from + shift, to: info.span.to + shift };
  const shiftedSpot = cached.standing.at.words ? { blocks: cached.standing.at.blocks, section: false, words: shiftedSpan } : cached.standing.at;
  return {
    rowRevision: cached.rowRevision,
    seenRevision: cached.seenRevision,
    followedTag,
    targetFresh: requireTargetExact ? cached.targetFresh : false,
    standing: { ...cached.standing, at: shiftedSpot },
    target: cached.target ? ({ at: cached.target.at as Place, since: nextVersion } as Target) : null,
    singleBlock: { ...info, rootIndex: newRootIndex, beforeRoot: newBeforeRoot, afterRoot: newAfterRoot, span: shiftedSpan },
  };
}
