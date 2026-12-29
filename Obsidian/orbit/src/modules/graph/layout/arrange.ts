import type { Anchor, Item, Space, Wire } from "./model.ts";

export const padding = 18;
export const passage = 68;
const gap = 24;
type Band = { items: Item[]; length: number; breadth: number };
export type Flow = { roots: Item[]; wires: Wire[] };

function move(items: Item[], u: number, v: number) {
  for (const item of items) {
    item.u += u;
    item.v += v;
  }
}

function shelfWidth(groups: Band[], aspect: number) {
  if (groups.length < 2) return groups[0]?.length ?? 0;
  let min = 0, max = 0;
  for (const t of groups) {
    min = Math.max(min, Math.ceil(t.length));
    max += Math.ceil(t.length) + gap;
  }
  for (let i = 0; i < 20 && min < max; i++) {
    const limit = Math.floor((min + max) / 2);
    let length = 0, row = 0, breadth = 0;
    for (const t of groups) {
      if (length + t.length > limit) {
        breadth += row + gap;
        length = row = 0;
      }
      row = Math.max(row, t.breadth);
      length += t.length + gap;
    }
    if ((breadth + row) * aspect > limit) min = limit + 1;
    else max = limit;
  }
  return max;
}

function pack(groups: Band[], aspect: number, space?: Space) {
  const down = space?.direction === "down";
  const dir = space?.direction;
  const previous = new Map<string, { u: number; v: number }>();
  if (space?.anchors) {
    for (const anchor of space.anchors) {
      if (anchor.direction && anchor.direction !== dir) continue;
      previous.set(anchor.id, down ? { u: anchor.y, v: anchor.x } : { u: anchor.x, v: anchor.y });
    }
  }
  const anchors: Anchor[] = [];
  const tiles = groups.map(group => {
    let matchedId = group.items[0]!.task.id;
    let pin: { u: number; v: number } | undefined;
    for (const member of group.items) {
      const found = previous.get(member.task.id);
      if (found) {
        matchedId = member.task.id;
        pin = found;
        break;
      }
    }
    const count = group.items.reduce((n, t) => n + t.count, 0);
    return { ...group, id: matchedId, count, pin };
  });
  tiles.sort((a, b) => {
    if (a.pin && b.pin) return a.pin.v - b.pin.v || a.pin.u - b.pin.u;
    return Number(!!b.pin) - Number(!!a.pin) || b.count - a.count;
  });
  const target = shelfWidth(tiles, aspect);
  let u = 0, v = 0, length = 0, breadth = 0, row = -1;
  for (const t of tiles) {
    if (t.pin) {
      if (t.pin.v !== row) {
        u = 0;
        row = t.pin.v;
        v = Math.max(row, breadth ? breadth + gap : 0);
      }
      u = Math.max(u, t.pin.u);
    } else if (u && u + t.length > target) {
      u = 0;
      v = breadth + gap;
    }
    if (space) anchors.push({ id: t.id, x: down ? v : u, y: down ? u : v, direction: space.direction });
    move(t.items, u, v);
    breadth = Math.max(breadth, v + t.breadth);
    length = Math.max(length, u + t.length);
    u += t.length + gap;
  }
  return { length, breadth, anchors };
}

function layers(items: Item[]) {
  const byStep = new Map<number, Item[]>(), spanning: Item[] = [];
  for (const item of items) {
    if (item.first !== item.last) {
      spanning.push(item);
      continue;
    }
    let layer = byStep.get(item.first);
    if (!layer) byStep.set(item.first, layer = []);
    layer.push(item);
  }
  const columns = [...byStep.values()].sort((a, b) => a[0]!.first - b[0]!.first);
  const position = (t: Item, i: number, group: Item[]) => { t.v = i - (group.length - 1) / 2; };
  for (const column of columns) column.forEach(position);
  if (columns.length > 1) for (let sweep = 0; sweep < 4; sweep++) {
    const forward = sweep % 2 === 0;
    for (const column of columns) {
      if (column.length < 2) continue;
      for (const item of column) {
        const peers = forward ? item.previous : item.next;
        if (peers.length) item.v = peers.reduce((n, p) => n + p.v, 0) / peers.length;
      }
      column.sort((a, b) => a.v - b.v).forEach(position);
    }
    columns.reverse();
  }
  let breadth = 0;
  for (const column of columns) {
    const total = column.reduce((n, t) => n + t.breadth + gap, -gap);
    breadth = Math.max(breadth, total);
  }
  for (const column of columns) {
    let cursor = (breadth - column.reduce((n, t) => n + t.breadth + gap, -gap)) / 2;
    for (const t of column) {
      t.v = cursor;
      cursor += t.breadth + gap;
    }
  }
  const tracks: { last: number; items: Item[]; breadth: number }[] = [];
  for (const t of spanning.sort((a, b) => a.first - b.first)) {
    let track = tracks.find(row => row.last < t.first);
    if (!track) {
      track = { last: t.last, items: [], breadth: 0 };
      tracks.push(track);
    }
    track.items.push(t);
    track.last = t.last;
    track.breadth = Math.max(t.breadth, track.breadth);
  }
  for (const track of tracks) {
    if (breadth) breadth += gap;
    move(track.items, 0, breadth);
    breadth += track.breadth;
  }
  return breadth;
}

function flow(roots: Item[], down: boolean, flows: Flow[]): Band {
  const breadth = layers(roots);
  const all = roots.slice();
  const widths = new Map<number, number>();
  let margin = 0;
  for (const t of all) {
    if (t.wires.length) {
      const returns = t.wires.some(w => w.back);
      if (returns) margin = padding;
      const peers = t.parent === roots[0]!.parent || (down && returns) ? roots : t.parent!.open;
      flows.push({ roots: peers, wires: t.wires });
    }
    for (const c of t.open) {
      all.push(c);
      if (c.first === t.first) c.lead = t.lead + padding + (down ? t.titleHeight : 0);
      if (c.last === t.last) c.trail = t.trail + padding;
    }
    const needed = t.lead + t.length + (t.first === t.last ? t.trail : 0);
    widths.set(t.first, Math.max(widths.get(t.first) ?? 0, needed));
  }
  const offsets = new Map<number, number>();
  let length = margin;
  for (const step of [...widths.keys()].sort((a, b) => a - b)) {
    offsets.set(step, length);
    length += widths.get(step)! + passage;
  }
  for (const t of all) {
    t.u = offsets.get(t.first)! + t.lead;
    const end = offsets.get(t.last)! + widths.get(t.last)!;
    if (t.open.length) t.length = end - t.u - t.trail;
    else t.trail = end - t.u - t.length;
  }
  for (let i = all.length - 1; i >= roots.length; i--) all[i]!.u -= all[i]!.parent!.u;
  const gutter = margin || (offsets.size > 2 ? padding : 0);
  move(roots, 0, gutter);
  return { items: roots, length: length - passage + margin, breadth: breadth + 2 * gutter };
}

function components(items: Item[], down: boolean, flows: Flow[]) {
  const joined = items.filter(t => t.external);
  const seen = new Set(joined), groups: Band[] = [];
  function expand(group: Item[]) {
    for (const t of group) {
      for (const peers of [t.next, t.previous]) for (const other of peers) {
        if (seen.has(other)) continue;
        seen.add(other);
        group.push(other);
      }
    }
  }
  expand(joined);
  for (const t of items) {
    if (seen.has(t)) continue;
    seen.add(t);
    const group = [t];
    expand(group);
    groups.push(group.length > 1 || t.wires.length
      ? flow(group, down, flows)
      : { items: group, length: t.length, breadth: t.breadth });
  }
  return { joined, groups };
}

export function arrange(visible: Item[], roots: Item[], space: Space) {
  const down = space.direction === "down";
  const safeW = Number.isFinite(space.width) && space.width > 0 ? space.width : 0;
  const safeH = Number.isFinite(space.height) && space.height > 0 ? space.height : 0;
  const aspect = safeW > 0 && safeH > 0 ? (down ? safeH / safeW : safeW / safeH) : 1;
  const flows: Flow[] = [];
  for (let i = visible.length - 1; i >= 0; i--) {
    const t = visible[i]!;
    if (t.parent) t.parent.count += t.count;
    t.first = t.last = t.start.step;
    t.length = down ? t.task.height : t.task.width;
    t.breadth = down ? t.task.width : t.task.height;
    if (!t.children.length) continue;
    const { joined, groups } = components(t.children, down, flows);
    t.open = joined;
    const inside = pack(groups, Math.sqrt(aspect));
    const start = padding + (down ? t.titleHeight : 0);
    const top = padding + (down ? 0 : t.titleHeight);
    let breadth = 0;
    if (t.open.length) {
      t.first = Infinity;
      for (const child of t.open) {
        t.first = Math.min(t.first, child.first);
        t.last = Math.max(t.last, child.last);
      }
      breadth = layers(t.open);
      move(t.open, 0, top);
      if (inside.breadth) breadth += gap;
    }
    if (inside.breadth) {
      const active = new Set(t.open);
      for (const child of t.children) {
        if (active.has(child)) continue;
        child.u += start;
        child.v += top + breadth;
      }
    }
    t.length = start + Math.max(down ? 0 : t.task.width, inside.length) + padding;
    t.breadth = top + Math.max(down ? t.task.width : 0, breadth + inside.breadth) + padding;
  }
  const { length, breadth, anchors } = pack(components(roots, down, flows).groups, aspect, space);
  for (const t of visible) if (t.parent) {
    t.u += t.parent.u;
    t.v += t.parent.v;
  }
  return { anchors, flows, width: down ? breadth : length, height: down ? length : breadth };
}
