export type Axis = "x" | "y";

export type ReachFindingCode = "text-clipped" | "truncated-without-reveal" | "element-clipped";

export type ElementRule = string | ((element: Element) => boolean);

export interface ReachOptions {
  readonly mode?: "desktop" | "touch" | "auto";
  readonly ignore?: ElementRule;
  readonly fullTextOf?: (element: Element) => string | null;
  readonly pannable?: ElementRule;
}

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface ClipSide {
  readonly from: number;
  readonly to: number;
  readonly play: readonly [number, number];
}

export interface Clip {
  readonly by: Element | null;
  readonly x: ClipSide | null;
  readonly y: ClipSide | null;
  readonly outer: Clip | null;
  readonly closed: boolean;
}

export interface Cut {
  readonly clip: Clip;
  readonly axis: Axis;
  readonly px: number;
  readonly signed: boolean;
}

export interface Reach {
  readonly cut: Cut | null;
  readonly gone: boolean;
}

const AXES: readonly Axis[] = ["x", "y"];

export function reach(box: Box, inner: Clip | null, signs: (clip: Clip, axis: Axis) => boolean, tolerancePx: number): Reach {
  let told: Cut | null = null;
  let gone = false;
  for (const axis of AXES) {
    const start = axis === "x" ? box.left : box.top;
    const end = axis === "x" ? box.right : box.bottom;
    const near = { low: start, high: start };
    const far = { low: end, high: end };
    for (let clip = inner; clip; clip = clip.outer) {
      const side = clip[axis];
      if (!side) continue;
      for (const edge of [near, far]) {
        const past = edge.low + side.play[0] > side.to;
        const low = Math.max(edge.low + side.play[0], side.from);
        const high = Math.min(edge.high + side.play[1], side.to);
        if (low <= high) {
          edge.low = low;
          edge.high = high;
          continue;
        }
        edge.low = edge.high = past ? side.to : side.from;
        if (low - high <= tolerancePx) continue;
        if (past === (edge === near)) gone = true;
        const cut: Cut = { clip, axis, px: low - high, signed: signs(clip, axis) };
        if (!cut.signed) return { cut, gone };
        told ??= cut;
      }
    }
  }
  return { cut: told, gone };
}
