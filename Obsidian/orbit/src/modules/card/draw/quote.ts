import type { XArticle, XCardData, XCardEmbed, XCommunityNote, XSegment, XUser } from "../../../contracts/card.ts";
import { fill } from "../../../ui/index.ts";
import { mountPictureSlot, renderMedia } from "./media.ts";
import { drawGlyph, drawHostIcon, mk, safeLink, type DrawCtx } from "./state.ts";
import { formatNumber, httpsUrl, langAttr } from "./when.ts";
import { say, WORDS } from "./words.ts";

export interface ShownAttachments {
  readonly card?: boolean;
  readonly article?: boolean;
  readonly quote?: boolean;
}

export const profileUrl = (handle: string): string => `https://x.com/${encodeURIComponent(handle)}`;
export const statusUrl = (id: string, handle = ""): string => `https://x.com/${handle ? encodeURIComponent(handle) : "i"}/status/${id}`;

export function visibleSegments(segments: readonly XSegment[], shown: ShownAttachments): XSegment[] {
  const out = segments
    .filter(seg => !seg.shownAs || !shown[seg.shownAs])
    .map(seg => ({ ...seg }));
  while (out.length && !out[out.length - 1]!.href && !out[out.length - 1]!.text.trim()) out.pop();
  const tail = out[out.length - 1];
  if (tail && !tail.href) out[out.length - 1] = { ...tail, text: tail.text.replace(/\s+$/, "") };
  return out;
}

export function renderAvatar(ctx: DrawCtx, parent: Element, user: XUser, compact = false): void {
  const wrap = mk(ctx.doc, parent, "span", compact ? "orbit-card-avatar orbit-card-avatar-sm" : "orbit-card-avatar");
  if (user.square) wrap.setAttribute("data-square", "");
  const initial = (Array.from(user.name || user.handle)[0] || "?").toUpperCase();
  const drawInitial = (holder: Element) => {
    mk(ctx.doc, holder, "span", "orbit-card-avatar-initial", initial);
  };
  if (!user.avatar) {
    drawInitial(wrap);
    return;
  }
  mountPictureSlot(ctx, wrap, {
    url: user.avatar,
    alt: "",
    imgClass: "orbit-card-avatar-img",
    allowPressButton: false,
    allowRetry: false,
    onFallback: holder => drawInitial(holder),
  });
}

export function renderBadge(ctx: DrawCtx, parent: Element, user: XUser): void {
  if (!user.badge) return;
  drawGlyph(
    ctx.doc,
    parent,
    "badge",
    `orbit-card-badge orbit-card-badge-${user.badge}`,
    say(WORDS.verified, ctx.language),
  );
}

export function renderSegments(ctx: DrawCtx, parent: Element, segments: readonly XSegment[], linked: boolean): void {
  for (const seg of segments) {
    if (!seg.href) {
      parent.append(ctx.doc.createTextNode(seg.text));
      continue;
    }
    if (linked && httpsUrl(seg.href)) {
      safeLink(ctx.doc, parent, seg.href, "orbit-card-entity", seg.text);
    } else {
      mk(ctx.doc, parent, "span", "orbit-card-entity", seg.text);
    }
  }
}

export function renderText(ctx: DrawCtx, parent: Element, post: XCardData, shown: ShownAttachments, linked: boolean): void {
  const segs = visibleSegments(post.segments, shown);
  if (!segs.length && (!linked || !post.note)) return;
  const tx = mk(ctx.doc, parent, "div", "orbit-card-text");
  tx.setAttribute("dir", "auto");
  const lang = langAttr(post.lang);
  if (lang) tx.setAttribute("lang", lang);
  renderSegments(ctx, tx, segs, linked);
  if (post.note) {
    tx.append(ctx.doc.createTextNode(linked ? "… " : "…"));
    if (linked) safeLink(ctx.doc, tx, post.url, "orbit-card-more", say(WORDS.showMore, ctx.language));
  }
}

export function renderMediaLink(ctx: DrawCtx, parent: Element, post: XCardData, linked: boolean): void {
  const line = mk(ctx.doc, parent, "div", "orbit-card-meta-line");
  if (linked) safeLink(ctx.doc, line, post.url, "orbit-card-entity", say(WORDS.mediaOnX, ctx.language));
  else mk(ctx.doc, line, "span", "orbit-card-entity", say(WORDS.mediaOnX, ctx.language));
}

export function renderEmbed(
  ctx: DrawCtx,
  parent: Element,
  kind: "preview" | "article",
  item: XCardEmbed | XArticle,
  fallbackUrl: string,
  linked: boolean,
): void {
  if (kind === "preview" && "kind" in item && item.kind === "poll") {
    const box = mk(ctx.doc, parent, "div", "orbit-card-poll");
    const total = item.choices.reduce((sum, choice) => sum + Math.max(0, choice.votes), 0);
    const top = Math.max(0, ...item.choices.map(choice => choice.votes));
    for (const choice of item.choices) {
      const share = total > 0 ? Math.round((Math.max(0, choice.votes) / total) * 100) : 0;
      const row = mk(ctx.doc, box, "div", "orbit-card-poll-row");
      if (item.final && total > 0 && choice.votes === top) row.setAttribute("data-winner", "");
      const bar = mk(ctx.doc, row, "span", "orbit-card-poll-bar");
      bar.style.inlineSize = `${share}%`;
      if (choice.image && httpsUrl(choice.image)) {
        const thumb = mk(ctx.doc, row, "span", "orbit-card-poll-thumb");
        mountPictureSlot(ctx, thumb, {
          url: choice.image,
          alt: "",
          imgClass: "orbit-card-poll-img",
          allowPressButton: false,
          allowRetry: false,
          onFallback: () => {},
        });
      }
      mk(ctx.doc, row, "span", "orbit-card-poll-label", choice.label);
      mk(ctx.doc, row, "span", "orbit-card-poll-pct", `${share}%`);
    }
    const summary = say(fill(WORDS.votes, { count: formatNumber(total, ctx.language) }), ctx.language)
      + (item.final ? ` · ${say(WORDS.final, ctx.language)}` : "");
    mk(ctx.doc, box, "div", "orbit-card-poll-foot", summary);
    return;
  }

  const isArt = kind === "article";
  const art = isArt ? (item as XArticle) : null;
  const preview = !isArt ? (item as Exclude<XCardEmbed, { readonly kind: "poll" }>) : null;
  const mode = isArt ? "article" : preview!.kind;
  const href = isArt
    ? (art!.id && /^\d+$/.test(art!.id) ? `https://x.com/i/article/${art!.id}` : fallbackUrl)
    : preview!.href;

  const box = mk(ctx.doc, parent, "div", `orbit-card-embed orbit-card-embed-${mode}`);
  const imageUrl = isArt ? art!.image : preview!.image;
  const w = isArt ? art!.w : preview!.w;
  const h = isArt ? art!.h : preview!.h;

  if (imageUrl && httpsUrl(imageUrl)) {
    const media = mk(ctx.doc, box, "div", "orbit-card-embed-media");
    if ((isArt || mode === "large") && w > 0 && h > 0) {
      media.style.setProperty("--orbit-card-aspect", (w / h).toFixed(4));
    }
    mountPictureSlot(ctx, media, {
      url: imageUrl,
      alt: "",
      imgClass: "orbit-card-embed-img",
      allowPressButton: true,
    });
    if (!isArt && preview!.player) {
      const badge = mk(ctx.doc, media, "span", "orbit-card-embed-play");
      drawHostIcon(ctx, badge, "play", "orbit-card-embed-play-icon");
    }
  }

  const body = mk(ctx.doc, box, "div", "orbit-card-embed-body");
  const eyebrow = isArt ? say(WORDS.article, ctx.language) : preview!.domain;
  if (eyebrow) mk(ctx.doc, body, "small", "orbit-card-embed-site", eyebrow);
  const title = isArt ? art!.title : preview!.title;
  if (title) {
    const heading = mk(ctx.doc, body, "strong", "orbit-card-embed-title");
    if (linked && httpsUrl(href)) safeLink(ctx.doc, heading, href, "orbit-card-embed-link", title);
    else heading.textContent = title;
  }
  const desc = isArt ? art!.text : preview!.description;
  if (desc) {
    const p = mk(ctx.doc, body, "p", "orbit-card-embed-desc", desc);
    p.setAttribute("dir", "auto");
  }
}

export function renderCommunityNote(ctx: DrawCtx, parent: Element, note: XCommunityNote, linked: boolean): void {
  const wrap = mk(ctx.doc, parent, "div", "orbit-card-note");
  const head = mk(ctx.doc, wrap, "div", "orbit-card-note-head");
  drawHostIcon(ctx, head, "users", "orbit-card-note-icon");
  const label = note.title || say(WORDS.communityNote, ctx.language);
  if (linked && note.href && httpsUrl(note.href)) {
    safeLink(ctx.doc, head, note.href, "orbit-card-note-title", label);
  } else {
    mk(ctx.doc, head, "span", "orbit-card-note-title", label);
  }
  const body = mk(ctx.doc, wrap, "div", "orbit-card-note-body");
  body.setAttribute("dir", "auto");
  renderSegments(ctx, body, note.segments, linked);
}

export function renderQuote(ctx: DrawCtx, parent: Element, quote: NonNullable<XCardData["quote"]>): void {
  if ("unavailable" in quote) {
    const empty = mk(ctx.doc, parent, "div", "orbit-card-quote", say(WORDS.quoteUnavailable, ctx.language));
    empty.setAttribute("data-unavailable", "");
    return;
  }
  const box = mk(ctx.doc, parent, "div", "orbit-card-quote");
  const head = mk(ctx.doc, box, "div", "orbit-card-quote-head");
  renderAvatar(ctx, head, quote.user, true);
  const nameWrap = safeLink(ctx.doc, head, quote.url, "orbit-card-quote-author");
  mk(ctx.doc, nameWrap, "strong", "orbit-card-quote-name", quote.user.name || quote.user.handle);
  renderBadge(ctx, nameWrap, quote.user);
  if (quote.user.handle) {
    mk(ctx.doc, head, "span", "orbit-card-handle", `@${quote.user.handle}`);
  }
  const look = ctx.card.look.x;
  renderText(ctx, box, quote, { article: Boolean(quote.article && look.previews) }, false);
  if (quote.mediaOnX && look.media) renderMediaLink(ctx, box, quote, false);
  if (quote.article && look.previews) renderEmbed(ctx, box, "article", quote.article, quote.url, false);
  if (quote.media.length && look.media) renderMedia(ctx, box, quote, false);
  if (quote.communityNote && look.communityNotes) renderCommunityNote(ctx, box, quote.communityNote, false);
}
