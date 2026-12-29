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
import { drawGlyph, drawMenuButton, drawRenewBar, part, safeLink, srOnly, type DrawCtx } from "./state.ts";
import { formatCount, formatDate } from "./when.ts";
import { say, WORDS } from "./words.ts";

export { visibleSegments };

export function renderPost(ctx: DrawCtx, parent: Element, post: XCardData, isRenewing: boolean): void {
  const { user } = post;
  const look = ctx.card.look;
  const prof = user.handle ? profileUrl(user.handle) : post.url;

  const card = part(parent, "article", "x");
  card.setAttribute("data-tweet-id", post.id);
  if (isRenewing) drawRenewBar(ctx, card);

  const head = part(card, "header", "x-head");
  const avatarLink = safeLink(head, prof, "avatar-link");
  renderAvatar(ctx, avatarLink, user, false);

  const author = part(head, "div", "author");
  const nameLink = safeLink(author, prof, "name-link");
  part(nameLink, "span", "name", user.name || user.handle);
  renderBadge(ctx, nameLink, user);
  if (user.handle) {
    safeLink(author, prof, "handle", `@${user.handle}`);
  }

  const tools = part(head, "div", "head-tools");
  const markLink = safeLink(tools, post.url, "x-mark");
  drawGlyph(ctx.doc, markLink, "x", "orbit-card-provider-glyph", say(WORDS.viewOnX, ctx.language));
  drawMenuButton(ctx, tools);

  if (post.replyTo.length && look.x.replyTo) {
    const reply = part(card, "div", "reply");
    reply.append(ctx.doc.createTextNode(`${say(WORDS.replyingTo, ctx.language)} `));
    post.replyTo.forEach((handle, idx) => {
      if (idx > 0) reply.append(ctx.doc.createTextNode(" "));
      safeLink(reply, profileUrl(handle), "entity", `@${handle}`);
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
    const newer = part(card, "small", "newer");
    safeLink(newer, statusUrl(post.latest, user.handle), "entity", say(WORDS.newerVersion, ctx.language));
  }

  const footer = part(card, "footer", "footer");
  const timeLink = safeLink(footer, post.url, "time-link");
  const formatted = formatDate(post.created, look.dateFormat, ctx.language);
  const timeEl = part(timeLink, "time", "time", formatted || say(WORDS.viewOnX, ctx.language));
  if (post.created) timeEl.setAttribute("datetime", post.created);
  if (post.edited) {
    timeLink.append(ctx.doc.createTextNode(` · ${say(WORDS.edited, ctx.language)}`));
  }

  if (look.x.counts && (post.replies != null || post.likes != null)) {
    const stats = part(footer, "div", "stats");
    const entries: readonly [kind: "reply" | "like", value: number | null, label: string][] = [
      ["reply", post.replies, say(WORDS.replies, ctx.language)],
      ["like", post.likes, say(WORDS.likes, ctx.language)],
    ];
    for (const [kind, value, label] of entries) {
      if (value == null) continue;
      const stat = safeLink(stats, post.url, `stat stat-${kind}`);
      drawGlyph(ctx.doc, stat, kind, "orbit-card-stat-glyph");
      srOnly(stat, `${label} ${value}`);
      part(stat, "span", "stat-value", formatCount(value, ctx.language));
    }
  }
}
