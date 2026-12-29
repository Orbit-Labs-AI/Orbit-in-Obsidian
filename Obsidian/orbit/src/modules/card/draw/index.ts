import { component, h, Native, s, type Host, type Language, type Life } from "../../../ui/index.ts";
import type { CardDrawing, DrawCard, PicturesOf } from "../parts.ts";
import { renderGitHub, renderWeb } from "./link.ts";
import { compositions, mediaLayout, picturesOf, ratioOf, type MediaLayout } from "./media.ts";
import { renderPost, visibleSegments } from "./post.ts";
import { renderLoading, renderPaperFallback, renderPress, renderProblem, type DrawCtx } from "./state.ts";
import { formatCount, formatDate, formatDuration, formatNumber, httpsUrl, langAttr, safePictureSrc, videoUrl } from "./when.ts";
import { problemMessage, say, WORDS, type ProblemWhy } from "./words.ts";

export {
  compositions,
  formatCount,
  formatDate,
  formatDuration,
  formatNumber,
  httpsUrl,
  langAttr,
  mediaLayout,
  picturesOf,
  problemMessage,
  ratioOf,
  safePictureSrc,
  say,
  videoUrl,
  visibleSegments,
  WORDS,
  type MediaLayout,
  type ProblemWhy,
};

function renderCardInto(holder: HTMLElement, card: CardDrawing, host: Host, life: Life, language: Language): void {
  const doc = holder.ownerDocument;
  holder.replaceChildren();

  const minWidth = card.ref.provider === "x" ? 280 : 240;
  const targetWidth = Math.max(card.ownWidth ?? card.look.width, minWidth);

  const box = doc.createElement("div");
  box.className = "orbit-card-box";
  box.setAttribute("data-align", card.look.align);
  box.setAttribute("data-density", card.look.density);
  box.setAttribute("data-scheme", card.look.colorScheme);
  box.setAttribute("data-on", card.on);
  box.setAttribute("data-provider", card.ref.provider);
  box.setAttribute("data-face", card.face.is);
  box.style.setProperty("--orbit-card-width", `${targetWidth}px`);
  box.style.setProperty("--orbit-card-media-height", `${card.look.mediaHeight}px`);
  holder.append(box);
  card.does.controls?.(box, life);

  const pictureUrls = card.face.is === "card" ? picturesOf(card.face.data) : [];
  const ctx: DrawCtx = {
    doc,
    host,
    life,
    language,
    card,
    pictureUrls,
    interactive: card.on === "screen",
  };

  if (card.face.is === "card") {
    const { data, isRenewing } = card.face;
    if (data.kind === "x") renderPost(ctx, box, data, isRenewing);
    else if (data.kind === "github") renderGitHub(ctx, box, data, isRenewing);
    else renderWeb(ctx, box, data, isRenewing);
    return;
  }

  if (card.on === "paper") {
    renderPaperFallback(ctx, box);
    return;
  }

  if (card.face.is === "loading") renderLoading(ctx, box);
  else if (card.face.is === "press") renderPress(ctx, box);
  else renderProblem(ctx, box, card.face.why);
}

const CardView = component({
  id: "card-view",
  name: ["链接卡片", "Link card"],
  purpose: ["在笔记中呈现 X 帖子、GitHub 条目或网页链接卡片。", "Draws an X post, GitHub item or web page link card."],
  props: { card: s.own<CardDrawing>() },
  words: {},
  role: "article",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const attach = (holder: HTMLElement, life: Life) => {
    ui.props.peek().card.does.watch?.(holder, life);
    let drawLife: Life | null = null;
    life.own(() => {
      drawLife?.end();
      drawLife = null;
    });
    life.effect(() => {
      const { card } = ui.props.value;
      const language = ui.host.language.value;
      drawLife?.end();
      drawLife = life.child();
      renderCardInto(holder, card, ui.host, drawLife, language);
    });
  };
  return () => h(Native, { mount: attach });
});

export const drawCard: DrawCard = (card: CardDrawing) => h(CardView, { card });

export type { PicturesOf };
