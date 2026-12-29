import type { CardData, XCardData, XMedia } from "../../../contracts/card.ts";
import { Button, h, type Life } from "../../../ui/index.ts";
import type { PicturesOf } from "../parts.ts";
import { mk, mountUi, safeLink, type DrawCtx } from "./state.ts";
import { formatDuration, httpsUrl, safePictureSrc, videoUrl } from "./when.ts";
import { say, WORDS } from "./words.ts";

const MAX_PICTURES = 21;

export interface MediaLayout {
  readonly cost: number;
  readonly rows: readonly number[];
  readonly heights: readonly number[];
  readonly aspect: number;
}

export const ratioOf = (item: { readonly w: number; readonly h: number }): number =>
  item.w > 0 && item.h > 0 ? item.w / item.h : 16 / 9;

const growOf = (share: number): string => String(Math.round(share * 10_000));

export function compositions(n: number): number[][] {
  if (n <= 0) return [[]];
  const out: number[][] = [];
  for (let first = 1; first <= n; first++) {
    for (const rest of compositions(n - first)) out.push([first, ...rest]);
  }
  return out;
}

export function mediaLayout(items: readonly { readonly w: number; readonly h: number }[]): MediaLayout {
  const ratios = items.map(ratioOf);
  let best: MediaLayout | null = null;
  for (const rows of compositions(ratios.length)) {
    let idx = 0;
    const heights = rows.map(size => {
      const sum = ratios.slice(idx, (idx += size)).reduce((a, b) => a + b, 0);
      return 1 / sum;
    });
    const total = heights.reduce((a, b) => a + b, 0);
    const fit = Math.min(1, 0.85 / total);
    const cost = heights.reduce((a, h) => a + Math.log((fit * h) / 0.45) ** 2, 0)
      + 2 * Math.log(fit) ** 2
      + 0.1 * (rows.length - 1);
    if (!best || cost < best.cost) best = { cost, rows, heights, aspect: 1 / total };
  }
  return best ?? { cost: 0, rows: [], heights: [], aspect: 16 / 9 };
}

function collectX(post: XCardData, add: (raw: unknown) => void, includeQuote: boolean): void {
  add(post.user.avatar);
  for (const item of post.media) add(item.src);
  if (post.card) {
    if (post.card.kind === "poll") {
      for (const choice of post.card.choices) add(choice.image);
    } else {
      add(post.card.image);
    }
  }
  if (post.article) add(post.article.image);
  if (includeQuote && post.quote && !("unavailable" in post.quote)) {
    collectX(post.quote, add, false);
  }
}

export const picturesOf: PicturesOf = (data: CardData): readonly string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: unknown) => {
    if (out.length >= MAX_PICTURES) return;
    const safe = httpsUrl(raw);
    if (!safe || seen.has(safe)) return;
    seen.add(safe);
    out.push(safe);
  };
  if (data.kind === "x") collectX(data, add, true);
  else {
    add(data.picture);
    add(data.icon);
  }
  return out;
};

export interface PictureSlotSpec {
  readonly url: string;
  readonly alt: string;
  readonly imgClass?: string;
  readonly allowPressButton?: boolean;
  readonly allowRetry?: boolean;
  readonly onFallback?: (holder: Element, state: "loading" | "press" | "failed", slotLife: Life) => void;
  readonly onShown?: (src: string) => void;
}

export function mountPictureSlot(ctx: DrawCtx, holder: Element, spec: PictureSlotSpec): void {
  const safeUrl = httpsUrl(spec.url);
  if (!safeUrl) {
    spec.onFallback?.(holder, "failed", ctx.life);
    return;
  }
  const index = ctx.pictureUrls.indexOf(safeUrl);
  const live = ctx.card.picture(safeUrl);
  let slotLife: Life | null = null;
  ctx.life.own(() => { slotLife?.end(); slotLife = null; });

  ctx.life.effect(() => {
    const pic = live.value;
    slotLife?.end();
    slotLife = ctx.life.child();
    holder.replaceChildren();
    holder.removeAttribute("data-pic-state");

    if (pic.is === "shown") {
      const safeSrc = safePictureSrc(pic.src);
      if (safeSrc) {
        holder.setAttribute("data-pic-state", "shown");
        const img = mk(ctx.doc, holder, "img", spec.imgClass);
        img.src = safeSrc;
        img.alt = spec.alt;
        img.decoding = "async";
        img.referrerPolicy = "no-referrer";
        img.draggable = false;
        spec.onShown?.(safeSrc);
        return;
      }
    }

    const state: "loading" | "press" | "failed" = pic.is === "shown" ? "failed" : pic.is;
    holder.setAttribute("data-pic-state", state);

    if (spec.onFallback) {
      spec.onFallback(holder, state, slotLife);
      return;
    }

    if (state === "press" && spec.allowPressButton && ctx.interactive && ctx.card.does.loadPicture && index >= 0) {
      const loadPic = ctx.card.does.loadPicture;
      mountUi(ctx, holder, "orbit-card-pic-action", () =>
        h(Button, { label: WORDS.pressImage, tone: "quiet", onPress: from => loadPic(index, from) }),
        slotLife,
      );
      return;
    }

    if (state === "failed") {
      const wrap = mk(ctx.doc, holder, "div", "orbit-card-pic-failed");
      mk(ctx.doc, wrap, "span", "orbit-card-pic-note", say(WORDS.imageFailed, ctx.language));
      if (spec.allowRetry !== false && ctx.interactive && ctx.card.does.loadPicture && index >= 0) {
        const loadPic = ctx.card.does.loadPicture;
        mountUi(ctx, wrap, "orbit-card-pic-action", () =>
          h(Button, { label: WORDS.retry, tone: "quiet", onPress: from => loadPic(index, from) }),
          slotLife,
        );
      }
      return;
    }

    if (state === "loading") {
      mk(ctx.doc, holder, "span", "orbit-card-pic-shimmer").setAttribute("aria-hidden", "true");
    }
  });
}

function renderMediaItem(ctx: DrawCtx, row: Element, post: XCardData, item: XMedia, interactive: boolean): void {
  const safeVideo = item.kind !== "photo" ? videoUrl(item.video) : null;
  const canPlay = interactive && ctx.interactive && ctx.card.look.x.playHere && Boolean(safeVideo);
  const targetHref = httpsUrl(item.href) ?? httpsUrl(post.url);
  const cell = mk(ctx.doc, row, "div", "orbit-card-media-cell");
  cell.style.flexGrow = growOf(ratioOf(item));

  let shownPoster: string | null = null;
  const stage = mk(ctx.doc, cell, "div", "orbit-card-media-stage");

  const startVideo = () => {
    if (!safeVideo || cell.querySelector("video")) return;
    cell.replaceChildren();
    const video = mk(ctx.doc, cell, "video", "orbit-card-video");
    video.src = safeVideo;
    if (shownPoster) video.poster = shownPoster;
    video.playsInline = true;
    video.preload = "auto";
    if (item.kind === "gif") {
      video.loop = true;
      video.muted = true;
    } else {
      video.controls = true;
    }
    video.play().catch(() => { video.controls = true; });
  };

  const picHolder = !canPlay && interactive && ctx.interactive && targetHref
    ? mk(ctx.doc, stage, "div", "orbit-card-media-slot")
    : stage;

  mountPictureSlot(ctx, picHolder, {
    url: item.src,
    alt: item.alt,
    imgClass: "orbit-card-media-img",
    allowPressButton: true,
    onShown: src => {
      shownPoster = src;
      if (!canPlay && interactive && ctx.interactive && targetHref) {
        const img = picHolder.firstElementChild;
        if (img) {
          const anchor = safeLink(ctx.doc, picHolder, targetHref, "orbit-card-media-link");
          anchor.append(img);
        }
      }
    },
  });

  if (item.kind !== "photo") {
    const tag = item.kind === "gif" ? say(WORDS.gif, ctx.language) : formatDuration(item.duration);
    mk(ctx.doc, cell, "span", "orbit-card-media-badge", tag);
    if (canPlay) {
      mountUi(ctx, cell, "orbit-card-play", () =>
        h(Button, { label: WORDS.playVideo, icon: "play", tone: "quiet", onPress: startVideo }),
      );
    }
  }
}

export function renderMedia(ctx: DrawCtx, parent: Element, post: XCardData, interactive: boolean): void {
  const items = post.media;
  if (!items.length) return;
  const lay = mediaLayout(items);
  const box = mk(ctx.doc, parent, "div", "orbit-card-media");
  box.style.setProperty("--orbit-card-aspect", lay.aspect.toFixed(4));

  if (post.sensitive && ctx.card.look.x.coverSensitive) {
    box.setAttribute("data-sensitive", "");
    if (interactive && ctx.interactive) {
      const veil = mk(ctx.doc, box, "div", "orbit-card-veil");
      mountUi(ctx, veil, "orbit-card-veil-action", () =>
        h(Button, {
          label: WORDS.sensitive,
          icon: "eye",
          tone: "quiet",
          onPress: () => {
            box.removeAttribute("data-sensitive");
            veil.remove();
          },
        }),
      );
    }
  }

  let idx = 0;
  lay.rows.forEach((size, rowIndex) => {
    const row = mk(ctx.doc, box, "div", "orbit-card-media-row");
    row.style.flexGrow = growOf(lay.heights[rowIndex]!);
    for (const item of items.slice(idx, idx + size)) {
      renderMediaItem(ctx, row, post, item, interactive);
    }
    idx += size;
  });
}
