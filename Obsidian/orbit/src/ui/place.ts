export type Side = "below" | "above" | "after" | "before";
export type Align = "start" | "center" | "end";
export type Size = { readonly width: number; readonly height: number };
export type Box = Size & { readonly left: number; readonly top: number };

export type Want = {
  readonly anchor: Box;
  readonly size: Size;
  /** The part of the window that can be seen: without the keyboard of a phone. */
  readonly room: Box;
  readonly side: Side;
  readonly align: Align;
  readonly gap: number;
  readonly edge: number;
};
export type Placed = Box & { readonly side: Side };

const opposite: Record<Side, Side> = { below: "above", above: "below", after: "before", before: "after" };
export const px = (value: number) => `${Math.round(value)}px`;
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** Beside the anchor, on the other side when only that one has the space, never outside the room. */
export function place({ anchor, size, room, side, align, gap, edge }: Want): Placed {
  const upright = side === "below" || side === "above";
  const space: Record<Side, number> = {
    below: room.top + room.height - edge - (anchor.top + anchor.height + gap),
    above: anchor.top - gap - (room.top + edge),
    after: room.left + room.width - edge - (anchor.left + anchor.width + gap),
    before: anchor.left - gap - (room.left + edge),
  };
  const need = upright ? size.height : size.width;
  const flip = space[side] < need && space[opposite[side]] > space[side];
  const at = flip ? opposite[side] : side;
  const most = { width: room.width - 2 * edge, height: room.height - 2 * edge };
  const width = Math.min(size.width, upright ? most.width : Math.max(0, Math.min(most.width, space[at])));
  const height = Math.min(size.height, upright ? Math.max(0, Math.min(most.height, space[at])) : most.height);
  const along = (start: number, length: number, own: number) =>
    align === "start" ? start : align === "end" ? start + length - own : start + (length - own) / 2;
  const left = at === "after" ? anchor.left + anchor.width + gap : at === "before" ? anchor.left - gap - width : along(anchor.left, anchor.width, width);
  const top = at === "below" ? anchor.top + anchor.height + gap : at === "above" ? anchor.top - gap - height : along(anchor.top, anchor.height, height);
  return {
    side: at, width, height,
    left: clamp(left, room.left + edge, room.left + room.width - edge - width),
    top: clamp(top, room.top + edge, room.top + room.height - edge - height),
  };
}

export type Edge = "n" | "e" | "s" | "w" | "ne" | "se" | "sw" | "nw";

/** A window inside its room: whole, at least as large as it must be unless the room is smaller. */
export function fit(box: Box, room: Box, least: Size, edge = 0): Box {
  const width = Math.min(Math.max(box.width, least.width), room.width - 2 * edge);
  const height = Math.min(Math.max(box.height, least.height), room.height - 2 * edge);
  return {
    width, height,
    left: clamp(box.left, room.left + edge, room.left + room.width - edge - width),
    top: clamp(box.top, room.top + edge, room.top + room.height - edge - height),
  };
}

/** Pulls one edge or corner; the opposite one stays where it is. */
export function stretch(box: Box, edge: Edge, dx: number, dy: number, room: Box, least: Size): Box {
  const right = box.left + box.width, bottom = box.top + box.height;
  const left = edge.includes("w") ? clamp(box.left + dx, room.left, right - least.width) : box.left;
  const top = edge.includes("n") ? clamp(box.top + dy, room.top, bottom - least.height) : box.top;
  return {
    left, top,
    width: (edge.includes("e") ? clamp(right + dx, box.left + least.width, room.left + room.width) : right) - left,
    height: (edge.includes("s") ? clamp(bottom + dy, box.top + least.height, room.top + room.height) : bottom) - top,
  };
}
