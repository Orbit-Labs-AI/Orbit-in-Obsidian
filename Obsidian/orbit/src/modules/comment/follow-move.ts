import { passages, type Anchors, type AnchorTransit, type PassageRow } from "../../contracts/anchor.ts";
import { followThread, threads, type Thread } from "../../contracts/comment.ts";
import type { CurrentPrivacy } from "./privacy.ts";
import { preparedFollow, type Follow } from "../../contracts/compose-follow.ts";

export function threadMoves(anchors: () => Anchors | undefined | Promise<Anchors | undefined>, privacy?: CurrentPrivacy) {
  const prepared = preparedFollow(followThread);
  const follow: Follow = async (route, eye) => {
    const move = (await anchors())?.follow;
    const allowed = (reader: typeof eye) => route.allowed(reader)
      && privacy?.(route.from, "visibility", reader) === "shared" && privacy(route.to, "content", reader) === "shared";
    if (!move || !allowed(eye)) return null;
    const changes: { row: Thread; transit: AnchorTransit }[] = [];
    const prior = new Map<string, string>(route.prior ? JSON.parse(route.prior) : []);
    for (const row of eye.all(threads, "shared")) {
      if (row.$.private || row.on !== route.from || row.$.open.length || !row.anchors.length || route.back && !prior.has(row.thread)) continue;
      const found = row.anchors.map(id => eye.get(passages, id)).filter((item): item is PassageRow => !!item && !item.$.private);
      if (found.length !== row.anchors.length) continue;
      const transit = move(route, found, prior.get(row.thread));
      if (transit) changes.push({ row, transit });
    }
    if (!changes.length) return null;
    return prepared.plan(route.move, changes.map(({ row, transit }) => [row.thread, transit.prior]), tx => {
      if (!allowed(tx.visible)) return 0;
      let count = 0;
      for (const { row, transit } of changes) {
        const current = tx.get(threads, row.thread);
        if (!current || current.$.private || current.on !== route.from || current.$.open.length || JSON.stringify(current.anchors) !== JSON.stringify(row.anchors)) continue;
        transit.apply(tx);
        tx.change(threads, row.thread, { on: route.to });
        count++;
      }
      return count;
    });
  };
  return { follow, write: prepared.write };
}
