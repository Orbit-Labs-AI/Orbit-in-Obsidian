import type { GitHubCardData, WebCardData } from "../../../contracts/card.ts";
import { fill } from "../../../ui/index.ts";
import { shortText } from "../links.ts";
import { hostOf } from "../sources.ts";
import { mountPictureSlot } from "./media.ts";
import { drawGlyph, drawHostIcon, drawMenuButton, drawRenewBar, part, safeLink, type DrawCtx } from "./state.ts";
import { formatCount, formatDate, httpsUrl } from "./when.ts";
import { say, WORDS } from "./words.ts";

const GH_STATES = {
  open: WORDS.ghOpen,
  closed: WORDS.ghClosed,
  merged: WORDS.ghMerged,
  draft: WORDS.ghDraft,
} as const;

function drawLink(ctx: DrawCtx, card: HTMLElement, data: GitHubCardData | WebCardData): void {
  const title = data.title || shortText(data.url);
  safeLink(card, data.url, "title", title);

  if (data.description) {
    const desc = part(card, "p", "desc", data.description);
    desc.setAttribute("dir", "auto");
  }

  if (data.picture && httpsUrl(data.picture)) {
    const media = part(card, "div", "web-media");
    mountPictureSlot(ctx, media, {
      url: data.picture,
      alt: "",
      imgClass: "web-img",
      allowPressButton: true,
    });
  }
}

export function renderGitHub(ctx: DrawCtx, parent: Element, data: GitHubCardData, isRenewing: boolean): void {
  const card = part(parent, "article", "link github");
  if (isRenewing) drawRenewBar(ctx, card);

  const head = part(card, "header", "source");
  drawGlyph(ctx.doc, head, "github", "orbit-card-provider-glyph");
  part(head, "span", "site", data.site || `GitHub · ${data.repo}`);
  drawMenuButton(ctx, head);
  drawLink(ctx, card, data);

  const formattedDate = formatDate(data.date, ctx.card.look.dateFormat, ctx.language);
  const stateKey = data.state && data.state in GH_STATES ? (data.state as keyof typeof GH_STATES) : null;
  const metaItems: string[] = [];

  if (data.itemKind === "repo") {
    metaItems.push(say(WORDS.ghRepo, ctx.language));
    if (data.language) metaItems.push(data.language);
    if (data.stars) metaItems.push(say(fill(WORDS.ghStars, { count: formatCount(data.stars, ctx.language) }), ctx.language));
  } else if (data.itemKind === "commit") {
    metaItems.push(say(WORDS.ghCommit, ctx.language));
    if (data.sha) metaItems.push(data.sha.slice(0, 7));
    if (data.author) metaItems.push(data.author);
    if (formattedDate) metaItems.push(formattedDate);
  } else {
    const kindWord = data.itemKind === "pr" ? WORDS.ghPull : WORDS.ghIssue;
    const tag = data.number != null ? `${say(kindWord, ctx.language)} #${data.number}` : say(kindWord, ctx.language);
    metaItems.push(tag);
    if (data.author) metaItems.push(`@${data.author}`);
    if (formattedDate) metaItems.push(formattedDate);
  }

  if (stateKey || metaItems.length) {
    const meta = part(card, "div", "meta");
    if (stateKey) {
      const pill = part(meta, "span", "gh-state", say(GH_STATES[stateKey], ctx.language));
      pill.setAttribute("data-gh-state", stateKey);
    }
    for (const item of metaItems) part(meta, "span", "meta-item", item);
  }
}

export function renderWeb(ctx: DrawCtx, parent: Element, data: WebCardData, isRenewing: boolean): void {
  const card = part(parent, "article", "link web");
  if (isRenewing) drawRenewBar(ctx, card);

  const head = part(card, "header", "source");
  const iconHolder = part(head, "span", "favicon");
  const drawGlobe = (holder: Element) => drawHostIcon(ctx, holder, "globe", "orbit-card-provider-icon");
  if (data.icon && httpsUrl(data.icon)) {
    mountPictureSlot(ctx, iconHolder, {
      url: data.icon,
      alt: "",
      imgClass: "favicon-img",
      allowPressButton: false,
      allowRetry: false,
      onFallback: holder => drawGlobe(holder),
    });
  } else {
    drawGlobe(iconHolder);
  }
  part(head, "span", "site", data.site || hostOf(data.url));
  drawMenuButton(ctx, head);
  drawLink(ctx, card, data);

  const formattedDate = formatDate(data.date, ctx.card.look.dateFormat, ctx.language);
  if (data.author || formattedDate) {
    const meta = part(card, "div", "meta");
    if (data.author) part(meta, "span", "meta-item", data.author);
    if (formattedDate) {
      const time = part(meta, "time", "meta-item", formattedDate);
      if (data.date) time.setAttribute("datetime", data.date);
    }
  }
}
