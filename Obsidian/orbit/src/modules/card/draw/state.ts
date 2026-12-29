import type { CardProviderId } from "../../../contracts/card.ts";
import { Button, h, LoadingState, menu, mount, type Child, type Host, type Language, type Life, type Words } from "../../../ui/index.ts";
import { shortText } from "../links.ts";
import type { CardDrawing } from "../parts.ts";
import { hostOf } from "../sources.ts";
import { httpsUrl } from "./when.ts";
import { problemMessage, say, WORDS, type ProblemWhy } from "./words.ts";

const SVG_NS = "http://www.w3.org/2000/svg";

export type GlyphName = "x" | "badge" | "reply" | "like" | "github";

const GLYPHS: Readonly<Record<GlyphName, string>> = {
  x: "M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.657l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z",
  badge: "M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.2-2.9-.81-3.91s-2.52-1.27-3.91-.81c-.66-1.31-1.91-2.19-3.34-2.19s-2.67.88-3.33 2.19c-1.4-.46-2.91-.2-3.92.81s-1.26 2.52-.8 3.91c-1.31.67-2.2 1.91-2.2 3.34s.89 2.67 2.2 3.34c-.46 1.39-.21 2.9.8 3.91s2.52 1.26 3.91.81c.67 1.31 1.91 2.19 3.34 2.19s2.68-.88 3.34-2.19c1.39.45 2.9.2 3.91-.81s1.27-2.52.81-3.91c1.31-.67 2.19-1.91 2.19-3.34zm-11.71 4.2L6.8 12.46l1.41-1.42 2.26 2.26 4.8-5.23 1.47 1.36z",
  reply: "M1.751 10c0-4.42 3.584-8.005 8.005-8.005h4.366c4.49 0 8.129 3.64 8.129 8.13 0 2.96-1.607 5.68-4.196 7.11L10 21.695v-3.69h-.244C5.335 18.005 1.751 14.42 1.751 10zm8.005-6.005a6.005 6.005 0 100 12.01H12v2.29l5.085-2.815a6.13 6.13 0 00-2.963-11.485H9.756z",
  like: "M20.884 13.19c-1.351 2.48-4.001 5.12-8.38 7.67l-.504.3-.504-.3c-4.379-2.55-7.029-5.19-8.38-7.67-1.36-2.5-1.41-4.86-.514-6.67.887-1.79 2.647-2.91 4.601-3.01 1.651-.09 3.368.56 4.797 2.01 1.429-1.45 3.146-2.1 4.797-2.01 1.954.1 3.714 1.22 4.601 3.01.896 1.81.846 4.17-.514 6.67z",
  github: "M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z",
};

export interface DrawCtx {
  readonly doc: Document;
  readonly host: Host;
  readonly life: Life;
  readonly language: Language;
  readonly card: CardDrawing;
  readonly pictureUrls: readonly string[];
  readonly interactive: boolean;
}

export function mk<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  parent: Element,
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

export function srOnly(doc: Document, parent: Element, text: string): HTMLSpanElement {
  const span = mk(doc, parent, "span", "orbit", text);
  span.setAttribute("data-unseen", "");
  return span;
}

export function safeLink(
  doc: Document,
  parent: Element,
  rawHref: unknown,
  cls?: string,
  text?: string,
): HTMLAnchorElement | HTMLSpanElement {
  const safe = httpsUrl(rawHref);
  if (!safe) return mk(doc, parent, "span", cls, text);
  const anchor = mk(doc, parent, "a", cls, text);
  anchor.href = safe;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  return anchor;
}

export function mountUi(ctx: DrawCtx, parent: Element, cls: string, draw: () => Child, life: Life = ctx.life): HTMLSpanElement {
  const holder = mk(ctx.doc, parent, "span", cls);
  const mounted = mount(ctx.host, holder, draw);
  life.own(mounted.end);
  return holder;
}

export function drawGlyph(doc: Document, parent: Element, name: GlyphName, cls?: string, label?: string): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  const path = doc.createElementNS(SVG_NS, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", cls ? `orbit-card-glyph ${cls}` : "orbit-card-glyph");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", GLYPHS[name]);
  svg.append(path);
  parent.append(svg);
  if (label) srOnly(doc, parent, label);
  return svg;
}

export function drawHostIcon(ctx: DrawCtx, parent: Element, name: string, cls?: string): HTMLSpanElement {
  const span = mk(ctx.doc, parent, "span", cls ? `orbit orbit-icon ${cls}` : "orbit orbit-icon");
  span.setAttribute("aria-hidden", "true");
  const svg = ctx.host.icon(name);
  if (svg) {
    svg.setAttribute("class", "orbit orbit-icon-picture");
    span.append(ctx.doc.adoptNode(svg));
  }
  return span;
}

export function drawProviderIcon(ctx: DrawCtx, parent: Element, provider: CardProviderId): void {
  if (provider === "x") drawGlyph(ctx.doc, parent, "x", "orbit-card-provider-glyph");
  else if (provider === "github") drawGlyph(ctx.doc, parent, "github", "orbit-card-provider-glyph");
  else drawHostIcon(ctx, parent, "globe", "orbit-card-provider-icon");
}

export function drawMenuButton(ctx: DrawCtx, parent: Element): void {
  if (!ctx.interactive || !ctx.card.does.menu) return;
  const open = menu(ctx.card.does.menu);
  mountUi(ctx, parent, "orbit-card-menu", () =>
    h(Button, { label: WORDS.cardMenu, icon: "ellipsis", tone: "quiet", onPress: open }),
  );
}

export function drawRenewBar(ctx: DrawCtx, cardEl: Element): void {
  if (!ctx.interactive) return;
  mountUi(ctx, cardEl, "orbit-card-renew", () =>
    h(LoadingState, { kind: "line", delay: 0, slowAfter: 30_000, deadline: 0, label: WORDS.renewing }),
  );
}

function frameLabel(provider: CardProviderId, url: string): string {
  const short = shortText(url);
  if (provider === "x") return "X";
  if (provider === "github") return `GitHub · ${short.replace(/[#@].*$/, "")}`;
  return hostOf(url) || short;
}

function openWordsFor(provider: CardProviderId): Words {
  if (provider === "x") return WORDS.openOnX;
  if (provider === "github") return WORDS.openPage;
  return WORDS.openLink;
}

export function renderPaperFallback(ctx: DrawCtx, parent: Element): void {
  const { ref } = ctx.card;
  const box = mk(ctx.doc, parent, "article", "orbit-card orbit-card-paper-link");
  const title = shortText(ref.url) || ref.url;
  safeLink(ctx.doc, box, ref.url, "orbit-card-title", title);
}

export function renderLoading(ctx: DrawCtx, parent: Element): void {
  const { ref } = ctx.card;
  const box = mk(ctx.doc, parent, "article", "orbit-card orbit-card-loading");
  box.setAttribute("aria-busy", "true");
  const head = mk(ctx.doc, box, "header", "orbit-card-source");
  drawProviderIcon(ctx, head, ref.provider);
  mk(ctx.doc, head, "span", "orbit-card-site", frameLabel(ref.provider, ref.url));
  drawMenuButton(ctx, head);
  mountUi(ctx, box, "orbit-card-skeleton", () =>
    h(LoadingState, { kind: "skeleton", shape: "text", count: 2, delay: 0, slowAfter: 30_000, deadline: 0, label: WORDS.loading }),
  );
}

export function renderPress(ctx: DrawCtx, parent: Element): void {
  const { ref, does } = ctx.card;
  const box = mk(ctx.doc, parent, "article", "orbit-card orbit-card-press");
  const head = mk(ctx.doc, box, "header", "orbit-card-source");
  drawProviderIcon(ctx, head, ref.provider);
  mk(ctx.doc, head, "span", "orbit-card-site", frameLabel(ref.provider, ref.url));
  drawMenuButton(ctx, head);
  safeLink(ctx.doc, box, ref.url, "orbit-card-title", shortText(ref.url) || ref.url);
  if (ctx.interactive && does.load) {
    const actions = mk(ctx.doc, box, "div", "orbit-card-actions");
    mountUi(ctx, actions, "orbit-card-action", () =>
      h(Button, { label: WORDS.pressLoad, tone: "quiet", onPress: does.load! }),
    );
  }
}

export function renderProblem(ctx: DrawCtx, parent: Element, why: ProblemWhy): void {
  const { ref, does } = ctx.card;
  const box = mk(ctx.doc, parent, "article", "orbit-card orbit-card-problem");
  box.setAttribute("data-why", why);
  const head = mk(ctx.doc, box, "header", "orbit-card-source");
  drawProviderIcon(ctx, head, ref.provider);
  mk(ctx.doc, head, "span", "orbit-card-site", frameLabel(ref.provider, ref.url));
  drawMenuButton(ctx, head);
  safeLink(ctx.doc, box, ref.url, "orbit-card-title", shortText(ref.url) || ref.url);
  const message = problemMessage(why, { provider: ref.provider, canConnect: Boolean(does.connect) });
  mk(ctx.doc, box, "p", "orbit-card-reason", say(message, ctx.language));
  const actions = mk(ctx.doc, box, "div", "orbit-card-actions");
  const safeHref = httpsUrl(ref.url);
  if (safeHref) {
    safeLink(ctx.doc, actions, safeHref, "orbit-card-open", say(openWordsFor(ref.provider), ctx.language));
  }
  if (ctx.interactive && why === "connect" && does.connect) {
    mountUi(ctx, actions, "orbit-card-action", () =>
      h(Button, { label: WORDS.connectGitHub, tone: "quiet", onPress: does.connect! }),
    );
  }
  if (ctx.interactive && does.load) {
    mountUi(ctx, actions, "orbit-card-action", () =>
      h(Button, { label: WORDS.retry, tone: "quiet", onPress: does.load! }),
    );
  }
  if (!actions.childNodes.length) actions.remove();
}
