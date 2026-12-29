import type { XCardData } from "../../../contracts/card.ts";
import { renderMedia } from "./media.ts";
import {
  profileUrl,
  renderAvatar,
  renderBadge,
  renderCommunityNote,
  renderEmbed,
  renderMediaLink,
  renderQuote,
  renderText,
  statusUrl,
  visibleSegments,
} from "./quote.ts";
import { drawGlyph, drawMenuButton, drawRenewBar, mk, safeLink, srOnly, type DrawCtx } from "./state.ts";
import { formatCount, formatDate } from "./when.ts";
import { say, WORDS } from "./words.ts";

export { visibleSegments };

export function renderPost(ctx: DrawCtx, parent: Element, post: XCardData, isRenewing: boolean): void {
  const { user } = post;
  const look = ctx.card.look;
  const prof = user.handle ? profileUrl(user.handle) : post.url;

  const card = mk(ctx.doc, parent, "article", "orbit-card orbit-card-x");
  card.setAttribute("data-tweet-id", post.id);
  if (isRenewing) drawRenewBar(ctx, card);

  const head = mk(ctx.doc, card, "header", "orbit-card-x-head");
  const avatarLink = safeLink(ctx.doc, head, prof, "orbit-card-avatar-link");
  renderAvatar(ctx, avatarLink, user, false);

  const author = mk(ctx.doc, head, "div", "orbit-card-author");
  const nameLink = safeLink(ctx.doc, author, prof, "orbit-card-name-link");
  mk(ctx.doc, nameLink, "span", "orbit-card-name", user.name || user.handle);
  renderBadge(ctx, nameLink, user);
  if (user.handle) {
    safeLink(ctx.doc, author, prof, "orbit-card-handle", `@${user.handle}`);
  }

  const tools = mk(ctx.doc, head, "div", "orbit-card-head-tools");
  const markLink = safeLink(ctx.doc, tools, post.url, "orbit-card-x-mark");
  drawGlyph(ctx.doc, markLink, "x", "orbit-card-provider-glyph", say(WORDS.viewOnX, ctx.language));
  drawMenuButton(ctx, tools);

  if (post.replyTo.length && look.x.replyTo) {
    const reply = mk(ctx.doc, card, "div", "orbit-card-reply");
    reply.append(ctx.doc.createTextNode(`${say(WORDS.replyingTo, ctx.language)} `));
    post.replyTo.forEach((handle, idx) => {
      if (idx > 0) reply.append(ctx.doc.createTextNode(" "));
      safeLink(ctx.doc, reply, profileUrl(handle), "orbit-card-entity", `@${handle}`);
    });
  }

  renderText(
    ctx,
    card,
    post,
    {
      card: Boolean(post.card && look.x.previews),
      article: Boolean(post.article && look.x.previews),
      quote: Boolean(post.quote && look.x.quotes),
    },
    true,
  );

  if (post.mediaOnX && look.x.media) renderMediaLink(ctx, card, post, true);
  if (post.media.length && look.x.media) renderMedia(ctx, card, post, true);
  if (post.card && look.x.previews) renderEmbed(ctx, card, "preview", post.card, post.url, true);
  if (post.article && look.x.previews) renderEmbed(ctx, card, "article", post.article, post.url, true);
  if (post.quote && look.x.quotes) renderQuote(ctx, card, post.quote);
  if (post.communityNote && look.x.communityNotes) renderCommunityNote(ctx, card, post.communityNote, true);

  if (post.latest && /^\d+$/.test(post.latest)) {
    const newer = mk(ctx.doc, card, "small", "orbit-card-newer");
    safeLink(ctx.doc, newer, statusUrl(post.latest, user.handle), "orbit-card-entity", say(WORDS.newerVersion, ctx.language));
  }

  const footer = mk(ctx.doc, card, "footer", "orbit-card-footer");
  const timeLink = safeLink(ctx.doc, footer, post.url, "orbit-card-time-link");
  const formatted = formatDate(post.created, look.dateFormat, ctx.language);
  const timeEl = mk(ctx.doc, timeLink, "time", "orbit-card-time", formatted || say(WORDS.viewOnX, ctx.language));
  if (post.created) timeEl.setAttribute("datetime", post.created);
  if (post.edited) {
    timeLink.append(ctx.doc.createTextNode(` · ${say(WORDS.edited, ctx.language)}`));
  }

  if (look.x.counts && (post.replies != null || post.likes != null)) {
    const stats = mk(ctx.doc, footer, "div", "orbit-card-stats");
    const entries: readonly [kind: "reply" | "like", value: number | null, label: string][] = [
      ["reply", post.replies, say(WORDS.replies, ctx.language)],
      ["like", post.likes, say(WORDS.likes, ctx.language)],
    ];
    for (const [kind, value, label] of entries) {
      if (value == null) continue;
      const stat = safeLink(ctx.doc, stats, post.url, `orbit-card-stat orbit-card-stat-${kind}`);
      drawGlyph(ctx.doc, stat, kind, "orbit-card-stat-glyph");
      srOnly(ctx.doc, stat, `${label} ${value}`);
      mk(ctx.doc, stat, "span", "orbit-card-stat-value", formatCount(value, ctx.language));
    }
  }
}
