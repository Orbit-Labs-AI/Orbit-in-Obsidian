import { followAnchor, passages, step, type Anchors, type Evidence, type FileKey, type PassageRow, type Step } from "../../contracts/anchor.ts";
import { followWords, type Transit } from "../../contracts/compose-follow.ts";
import { Refusal, type Tx } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import { digest, nameOf, readEvidence, spotAt, stepOf, toStoredStep, versionOf } from "./rules.ts";

export function destinationStep(basis: Evidence, recent: Step | null, blocks: Transit["blocks"], version: string, tree: MarkdownTree, file: FileKey): Step | null {
  const at = recent?.sure && recent.version === version && recent.of === nameOf(readEvidence(basis)) ? recent : basis;
  if (at.version !== version || !at.span) return null;
  const { from, to } = at.span;
  for (const pair of blocks) {
    const { start, end, now, until } = pair;
    if (start == null || end == null || now == null || until == null || start > from || end < to) continue;
    const span = { from: from + now - start, to: to + now - start };
    if (span.to > until || digest(tree.text.slice(span.from, span.to)) !== basis.sum) continue;
    const spot = spotAt(tree, span);
    if (spot) return toStoredStep(stepOf(tree, file, versionOf(tree), readEvidence(basis), spot, true));
  }
  return null;
}

export function anchorMoves() {
  let applying: { tx: Tx; route: Transit; write(): number } | undefined;
  const follow: NonNullable<Anchors["follow"]> = (route, rows, old) => {
    const tree = parse(route.text);
    const prior = old ? JSON.parse(old) as Record<string, { of: string; step: Step | null }> : null;
    const changes: { row: PassageRow; next: Step | null }[] = [];
    for (const row of rows) {
      const basis = row.chosen ?? row.read;
      if (row.$.private || row.$.open.length || row.file !== route.from || !basis) return null;
      if (route.back && prior?.[row.key]?.of !== nameOf(readEvidence(basis))) return null;
      const restore = prior?.[row.key]?.step;
      const next = route.back ? restore == null ? null : step.check(restore, "") : destinationStep(basis, row.step, route.blocks, route.version, tree, route.to);
      if (!route.back && !next) return null;
      changes.push({ row, next });
    }
    return {
      prior: JSON.stringify(Object.fromEntries(rows.map(row => [row.key, { of: nameOf(readEvidence((row.chosen ?? row.read)!)), step: row.step }]))),
      apply(tx) {
        applying = { tx, route, write() {
          for (const { row, next } of changes) {
            const current = tx.need(passages, row.key);
            if (current.$.private || current.file !== route.from || current.$.open.length
              || JSON.stringify(current.chosen) !== JSON.stringify(row.chosen) || JSON.stringify(current.step) !== JSON.stringify(row.step)) {
              throw new Refusal("not-prepared", followWords.refuses["not-prepared"]);
            }
            tx.change(passages, row.key, { file: route.to, step: next });
          }
          return changes.length;
        } };
        try { tx.do(followAnchor, { move: route.move }); } finally { applying = undefined; }
      },
    };
  };
  return { follow, write(tx: Tx, { move }: { move: Transit["move"] }) {
    if (applying?.tx !== tx || applying.route.move !== move || !applying.route.allowed(tx.visible)) throw new Refusal("not-prepared", followWords.refuses["not-prepared"]);
    return { count: applying.write() };
  } };
}
