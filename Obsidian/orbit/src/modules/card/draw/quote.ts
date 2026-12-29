import type { XArticle, XCardData, XCardEmbed, XCommunityNote, XSegment, XUser } from "../../../contracts/card.ts";
import { fill } from "../../../ui/index.ts";
import { mountPictureSlot, renderMedia } from "./media.ts";
import { drawGlyph, drawHostIcon, part, safeLink, type DrawCtx } from "./state.ts";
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
  const wrap = part(parent, "span", compact ? "avatar avatar-sm" : "avatar");
  if (user.square) wrap.setAttribute("data-square", "");
  const initial = (Array.from(user.name || user.handle)[0] || "?").toUpperCase();
  const drawInitial = (holder: Element) => {
    part(holder, "span", "avatar-initial", initial);
  };
  if (!user.avatar) {
    drawInitial(wrap);
    return;
  }
  mountPictureSlot(ctx, wrap, {
    url: user.avatar,
    alt: "",
    imgClass: "avatar-img",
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
      safeLink(parent, seg.href, "entity", seg.text);
    } else {
      part(parent, "span", "entity", seg.text);
    }
  }
}

export function renderText(ctx: DrawCtx, parent: Element, post: XCardData, shown: ShownAttachments, linked: boolean): void {
  const segs = visibleSegments(post.segments, shown);
  if (!segs.length && (!linked || !post.note)) return;
  const tx = part(parent, "div", "text");
  tx.setAttribute("dir", "auto");
  const lang = langAttr(post.lang);
  if (lang) tx.setAttribute("lang", lang);
  renderSegments(ctx, tx, segs, linked);
  if (post.note) {
    tx.append(ctx.doc.createTextNode(linked ? "… " : "…"));
    if (linked) safeLink(tx, post.url, "more", say(WORDS.showMore, ctx.language));
  }
}

export function renderMediaLink(ctx: DrawCtx, parent: Element, post: XCardData, linked: boolean): void {
  const line = part(parent, "div", "meta-line");
  if (linked) safeLink(line, post.url, "entity", say(WORDS.mediaOnX, ctx.language));
  else part(line, "span", "entity", say(WORDS.mediaOnX, ctx.language));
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
    const box = part(parent, "div", "poll");
    const total = item.choices.reduce((sum, choice) => sum + Math.max(0, choice.votes), 0);
    const top = Math.max(0, ...item.choices.map(choice => choice.votes));
    for (const choice of item.choices) {
      const share = total > 0 ? Math.round((Math.max(0, choice.votes) / total) * 100) : 0;
      const row = part(box, "div", "poll-row");
      if (item.final && total > 0 && choice.votes === top) row.setAttribute("data-winner", "");
      const bar = part(row, "span", "poll-bar");
      bar.style.inlineSize = `${share}%`;
      if (choice.image && httpsUrl(choice.image)) {
        const thumb = part(row, "span", "poll-thumb");
        mountPictureSlot(ctx, thumb, {
          url: choice.image,
          alt: "",
          imgClass: "poll-img",
          allowPressButton: false,
          allowRetry: false,
          onFallback: () => {},
        });
      }
      part(row, "span", "poll-label", choice.label);
      part(row, "span", "poll-pct", `${share}%`);
    }
    const summary = say(fill(WORDS.votes, { count: formatNumber(total, ctx.language) }), ctx.language)
      + (item.final ? ` · ${say(WORDS.final, ctx.language)}` : "");
    part(box, "div", "poll-foot", summary);
    return;
  }

  const isArt = kind === "article";
  const art = isArt ? (item as XArticle) : null;
  const preview = !isArt ? (item as Exclude<XCardEmbed, { readonly kind: "poll" }>) : null;
  const mode = isArt ? "article" : preview!.kind;
  const href = isArt
    ? (art!.id && /^\d+$/.test(art!.id) ? `https://x.com/i/article/${art!.id}` : fallbackUrl)
    : preview!.href;

  const box = part(parent, "div", `embed embed-${mode}`);
  const imageUrl = isArt ? art!.image : preview!.image;
  const w = isArt ? art!.w : preview!.w;
  const h = isArt ? art!.h : preview!.h;

  if (imageUrl && httpsUrl(imageUrl)) {
    const media = part(box, "div", "embed-media");
    if ((isArt || mode === "large") && w > 0 && h > 0) {
      media.style.setProperty("--orbit-card-aspect", (w / h).toFixed(4));
    }
    mountPictureSlot(ctx, media, {
      url: imageUrl,
      alt: "",
      imgClass: "embed-img",
      allowPressButton: true,
    });
    if (!isArt && preview!.player) {
      const badge = part(media, "span", "embed-play");
      drawHostIcon(ctx, badge, "play", "orbit-card-embed-play-icon");
    }
  }

  const body = part(box, "div", "embed-body");
  const eyebrow = isArt ? say(WORDS.article, ctx.language) : preview!.domain;
  if (eyebrow) part(body, "small", "embed-site", eyebrow);
  const title = isArt ? art!.title : preview!.title;
  if (title) {
    const heading = part(body, "strong", "embed-title");
    if (linked && httpsUrl(href)) safeLink(heading, href, "embed-link", title);
    else heading.textContent = title;
  }
  const desc = isArt ? art!.text : preview!.description;
  if (desc) {
    const p = part(body, "p", "embed-desc", desc);
    p.setAttribute("dir", "auto");
  }
}

export function renderCommunityNote(ctx: DrawCtx, parent: Element, note: XCommunityNote, linked: boolean): void {
  const wrap = part(parent, "div", "note");
  const head = part(wrap, "div", "note-head");
  drawHostIcon(ctx, head, "users", "orbit-card-note-icon");
  const label = note.title || say(WORDS.communityNote, ctx.language);
  if (linked && note.href && httpsUrl(note.href)) {
    safeLink(head, note.href, "note-title", label);
  } else {
    part(head, "span", "note-title", label);
  }
  const body = part(wrap, "div", "note-body");
  body.setAttribute("dir", "auto");
  renderSegments(ctx, body, note.segments, linked);
}

export function renderQuote(ctx: DrawCtx, parent: Element, quote: NonNullable<XCardData["quote"]>): void {
  if ("unavailable" in quote) {
    const empty = part(parent, "div", "quote", say(WORDS.quoteUnavailable, ctx.language));
    empty.setAttribute("data-unavailable", "");
    return;
  }
  const box = part(parent, "div", "quote");
  const head = part(box, "div", "quote-head");
  renderAvatar(ctx, head, quote.user, true);
  const nameWrap = safeLink(head, quote.url, "quote-author");
  part(nameWrap, "strong", "quote-name", quote.user.name || quote.user.handle);
  renderBadge(ctx, nameWrap, quote.user);
  if (quote.user.handle) {
    part(head, "span", "handle", `@${quote.user.handle}`);
  }
  const look = ctx.card.look.x;
  renderText(ctx, box, quote, { article: Boolean(quote.article && look.previews) }, false);
  if (quote.mediaOnX && look.media) renderMediaLink(ctx, box, quote, false);
  if (quote.article && look.previews) renderEmbed(ctx, box, "article", quote.article, quote.url, false);
  if (quote.media.length && look.media) renderMedia(ctx, box, quote, false);
  if (quote.communityNote && look.communityNotes) renderCommunityNote(ctx, box, quote.communityNote, false);
}
