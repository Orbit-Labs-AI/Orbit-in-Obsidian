import { signal } from "@preact/signals";
import type { CardData, CardRef, GitHubCardData, WebCardData, XCardData } from "../../../../../src/contracts/card.ts";
import { drawCard, picturesOf } from "../../../../../src/modules/card/draw/index.ts";
import type { CardDrawing, CardFace, CardLook, CardPicture } from "../../../../../src/modules/card/parts.ts";
import { prunePost } from "../../../../../src/modules/card/sources.ts";
import { mount, type From, type Lines } from "../../../../../src/ui/index.ts";
import { pageHost } from "../../../../ui/gallery/host.ts";
import themes from "../../../../ui/host/themes.json" with { type: "json" };
import * as fixtures from "../../fixtures.ts";

function wear(name: string, size: string) {
  document.body.className = `theme-${name.endsWith("-dark") ? "dark" : "light"} mod-macos`;
  document.body.style.cssText = Object.entries((themes as Record<string, Record<string, string>>)[name] ?? {})
    .map(([key, value]) => `${key}:${value}`)
    .join(";");
  document.body.style.setProperty("--font-text-size", `${size}px`);
}

function svgPic(label: string, w: number, h: number, bg: string, fg: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${bg}"/><circle cx="${Math.round(w * 0.78)}" cy="${Math.round(h * 0.28)}" r="${Math.max(12, Math.round(Math.min(w, h) * 0.12))}" fill="${fg}" opacity="0.35"/><path d="M0 ${Math.round(h * 0.76)} Q${Math.round(w * 0.35)} ${Math.round(h * 0.56)} ${Math.round(w * 0.65)} ${Math.round(h * 0.72)} T${w} ${Math.round(h * 0.68)} V${h} H0Z" fill="${fg}" opacity="0.45"/><text x="${Math.round(w * 0.06)}" y="${Math.round(h * 0.18)}" fill="${fg}" font-family="sans-serif" font-size="${Math.max(14, Math.round(Math.min(w, h) * 0.1))}" font-weight="600">${label}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const DEFAULT_LOOK: CardLook = {
  density: "comfortable",
  width: 550,
  mediaHeight: 440,
  align: "left",
  colorScheme: "auto",
  dateFormat: "datetime",
  x: {
    media: true,
    playHere: true,
    coverSensitive: true,
    quotes: true,
    previews: true,
    communityNotes: true,
    replyTo: true,
    counts: true,
  },
};

export interface DemoAction {
  readonly id: string;
  readonly kind: "load" | "loadPicture" | "connect" | "menu";
  readonly index?: number;
  readonly trusted?: boolean;
}

export function buildShowcase(actions: DemoAction[]) {
  const picSignals = new Map<string, ReturnType<typeof signal<CardPicture>>>();
  const pressUrls = new Set<string>(["https://pbs.twimg.com/media/TAP1.jpg"]);
  const failedUrls = new Set<string>(["https://pbs.twimg.com/media/FAIL1.jpg"]);

  const pictureFor = (url: string) => {
    let sig = picSignals.get(url);
    if (!sig) {
      if (pressUrls.has(url)) {
        sig = signal<CardPicture>({ is: "press" });
      } else if (failedUrls.has(url)) {
        sig = signal<CardPicture>({ is: "failed" });
      } else {
        const isAvatar = url.includes("profile_images");
        const isIcon = url.includes("favicon");
        const src = isAvatar
          ? svgPic("A", 96, 96, "#d9e9f0", "#1d6a8a")
          : isIcon
            ? svgPic("W", 32, 32, "#e5eef2", "#1d6a8a")
            : svgPic(url.split("/").pop()?.slice(0, 12) || "IMG", 800, 450, "#dfe9ed", "#1d6a8a");
        sig = signal<CardPicture>({ is: "shown", src });
      }
      picSignals.set(url, sig);
    }
    return sig;
  };

  const makeMenu = (id: string): Lines => () => [
    {
      id: "card.switch",
      label: ["显示为普通链接", "Show as plain link"],
      section: "change",
      onPress: (from: From) => { actions.push({ id, kind: "menu", trusted: Boolean(from.event?.isTrusted) }); },
    },
    {
      id: "card.copy",
      label: ["复制网址", "Copy address"],
      section: "share",
      onPress: () => { actions.push({ id, kind: "menu" }); },
    },
  ];

  const baseX = prunePost(fixtures.entities);
  const replyPost = prunePost(fixtures.reply);
  const notePost = prunePost(fixtures.note);
  const editedPost = prunePost(fixtures.staleEdit);
  const fullTextPost: XCardData = {
    ...baseX,
    id: "2001",
    replyTo: replyPost.replyTo,
    note: notePost.note,
    edited: editedPost.edited,
    latest: editedPost.latest,
    media: [],
  };

  const makePhotos = (count: number): XCardData => ({
    ...baseX,
    id: `201${count}`,
    segments: [{ text: `${count} uncropped photo(s) in proportional layout.` }],
    media: Array.from({ length: count }, (_, idx) => ({
      kind: "photo" as const,
      src: `https://pbs.twimg.com/media/PHOTO_${count}_${idx + 1}.jpg`,
      href: `https://x.com/sample/status/201${count}/photo/${idx + 1}`,
      alt: `Sample photo ${idx + 1}`,
      w: idx % 2 === 0 ? 1600 : 900,
      h: idx % 2 === 0 ? 900 : 1200,
    })),
  });

  const mediaPost = prunePost(fixtures.media);
  const gifPost: XCardData = { ...mediaPost, id: "2020", segments: [{ text: "Animated GIF clip" }], media: [mediaPost.media[1]!] };
  const videoPost: XCardData = { ...mediaPost, id: "2021", segments: [{ text: "Inline video clip" }], media: [mediaPost.media[0]!] };
  const foreignVideoPost: XCardData = {
    ...mediaPost,
    id: "2022",
    segments: [{ text: "Foreign host video must open on X" }],
    media: [{ ...mediaPost.media[0]!, video: "https://evil.example/v.mp4" }],
  };
  const quotePost = prunePost(fixtures.quote);
  const quoteGonePost = prunePost(fixtures.quoteGone);
  const pollPost: XCardData = {
    ...prunePost(fixtures.poll),
    card: {
      kind: "poll",
      final: true,
      choices: [
        { label: "Red", votes: 41476, image: "https://pbs.twimg.com/media/POLL1.jpg" },
        { label: "Blue", votes: 57063, image: "" },
        { label: "Green", votes: 0, image: "" },
      ],
    },
  };
  const articlePost = prunePost(fixtures.article);
  const previewLargePost = prunePost(fixtures.linkCard);
  const previewPlayerPost = prunePost(fixtures.player);
  const previewSmallPost: XCardData = {
    ...previewLargePost,
    id: "2029",
    card: previewLargePost.card && previewLargePost.card.kind !== "poll"
      ? { ...previewLargePost.card, kind: "small" }
      : null,
  };
  const communityNotePost = prunePost(fixtures.communityNote(true));
  const sensitivePost: XCardData = { ...makePhotos(1), id: "2031", sensitive: true, segments: [{ text: "Sensitive media post" }] };
  const tapPicPost: XCardData = {
    ...baseX,
    id: "2032",
    segments: [{ text: "Tap to show picture on phone" }],
    media: [{ kind: "photo", src: "https://pbs.twimg.com/media/TAP1.jpg", href: null, alt: "Tap photo", w: 1200, h: 800 }],
  };
  const failedPicPost: XCardData = {
    ...baseX,
    id: "2033",
    segments: [{ text: "Failed picture retry" }],
    media: [{ kind: "photo", src: "https://pbs.twimg.com/media/FAIL1.jpg", href: null, alt: "Fail photo", w: 1200, h: 800 }],
  };
  const hostilePost: XCardData = {
    ...baseX,
    id: "2034",
    url: "javascript:alert(1)",
    user: { ...baseX.user, name: "<img src=x onerror=alert(1)>Safe", handle: "safe" },
    segments: [
      { text: "<script>window.__xss=1</script> " },
      { text: "bad-js", href: "javascript:alert(2)" },
      { text: " " },
      { text: "http-only", href: "http://example.org/plain" },
      { text: " " },
      { text: "good-https", href: "https://example.org/safe" },
    ],
    media: [],
  };

  const ghIssue: GitHubCardData = {
    kind: "github", v: 1, itemKind: "issue", repo: "Orbit-Labs-AI/Orbit-in-Obsidian",
    url: "https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/42",
    site: "GitHub · Orbit-Labs-AI/Orbit-in-Obsidian",
    title: "Link cards keep their height while scrolling long notes",
    description: "Store measured heights per width and reserve media aspect ratio before images arrive.",
    picture: "", icon: "", author: "linche", date: "2026-12-11T09:20:00Z", number: 42, state: "open",
  };
  const ghPr: GitHubCardData = {
    kind: "github", v: 1, itemKind: "pr", repo: "Orbit-Labs-AI/Orbit-in-Obsidian",
    url: "https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/pull/108",
    site: "GitHub · Orbit-Labs-AI/Orbit-in-Obsidian",
    title: "Unify X, GitHub and web link cards on the new kernel",
    description: "Moves card rendering into src/modules/card/draw with full mobile and paper support.",
    picture: "", icon: "", author: "ada", date: "2026-12-18", number: 108, state: "merged",
  };
  const ghRepo: GitHubCardData = {
    kind: "github", v: 1, itemKind: "repo", repo: "Orbit-Labs-AI/Orbit-in-Obsidian",
    url: "https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian",
    site: "GitHub · Orbit-Labs-AI/Orbit-in-Obsidian",
    title: "Orbit-Labs-AI/Orbit-in-Obsidian",
    description: "One unified Orbit plugin for personal and team vaults.",
    picture: "", icon: "", author: "Orbit-Labs-AI", date: "2026-12-20", stars: 1420, language: "TypeScript",
  };
  const ghCommit: GitHubCardData = {
    kind: "github", v: 1, itemKind: "commit", repo: "Orbit-Labs-AI/Orbit-in-Obsidian",
    url: "https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/commit/a1b2c3d4e5f60708090a",
    site: "GitHub · Orbit-Labs-AI/Orbit-in-Obsidian",
    title: "feat(card): draw X, GitHub, web and state link cards",
    description: "", picture: "", icon: "", author: "linche", date: "2026-12-29T10:00:00Z", sha: "a1b2c3d4e5f60708090a",
  };
  const webWithPic: WebCardData = {
    kind: "web", v: 1, url: "https://arxiv.org/abs/2612.01234", site: "arXiv",
    title: "Stereotypical sleep in cachalots",
    description: "Drift dives of sperm whales, recorded with suction-cup tags in the Azores.",
    picture: "https://arxiv.org/static/whales.jpg", icon: "https://arxiv.org/favicon.ico",
    author: "Miller et al.", date: "2026-12-11",
  };
  const webNoPic: WebCardData = {
    kind: "web", v: 1, url: "https://example.org/notes/whales", site: "example.org",
    title: "Whale acoustics field notes without cover image",
    description: "A plain metadata-only web page card with no image slot.",
    picture: "", icon: "", author: "", date: "",
  };

  const refOf = (data: CardData): CardRef => ({
    id: data.kind === "x" ? `x:${data.id}` : data.kind === "github" ? `github:${data.itemKind}:${data.repo}` : `web:${data.url}`,
    provider: data.kind,
    key: data.kind === "x" ? data.id : data.url,
    url: data.url,
  });

  const entries: { readonly id: string; readonly drawing: CardDrawing }[] = [];
  const addCard = (id: string, data: CardData, extra: Partial<CardDrawing> = {}, faceExtra: Partial<Extract<CardFace, { is: "card" }>> = {}) => {
    const urls = picturesOf(data);
    entries.push({
      id,
      drawing: {
        ref: refOf(data),
        face: { is: "card", data, isOld: false, isRenewing: false, ...faceExtra },
        look: DEFAULT_LOOK,
        on: "screen",
        ownWidth: null,
        picture: pictureFor,
        does: {
          menu: makeMenu(id),
          load: from => { actions.push({ id, kind: "load", trusted: Boolean(from.event?.isTrusted) }); },
          loadPicture: (index, from) => {
            actions.push({ id, kind: "loadPicture", index, trusted: Boolean(from.event?.isTrusted) });
            const target = urls[index];
            if (target) {
              const sig = pictureFor(target);
              sig.value = { is: "shown", src: svgPic(`PIC#${index}`, 800, 450, "#d2e5ec", "#1d6a8a") };
            }
          },
        },
        ...extra,
      },
    });
  };

  const addState = (id: string, ref: CardRef, face: CardFace, extra: Partial<CardDrawing> = {}) => {
    entries.push({
      id,
      drawing: {
        ref,
        face,
        look: DEFAULT_LOOK,
        on: "screen",
        ownWidth: null,
        picture: pictureFor,
        does: {
          menu: makeMenu(id),
          load: from => { actions.push({ id, kind: "load", trusted: Boolean(from.event?.isTrusted) }); },
          ...(face.is === "problem" && face.why === "connect" && id !== "problem-connect-mobile"
            ? { connect: from => { actions.push({ id, kind: "connect", trusted: Boolean(from.event?.isTrusted) }); } }
            : {}),
        },
        ...extra,
      },
    });
  };

  addCard("x-text", fullTextPost);
  addCard("x-photo-1", makePhotos(1));
  addCard("x-photo-2", makePhotos(2));
  addCard("x-photo-3", makePhotos(3));
  addCard("x-photo-4", makePhotos(4));
  addCard("x-gif", gifPost);
  addCard("x-video", videoPost);
  addCard("x-foreign-video", foreignVideoPost);
  addCard("x-quote", quotePost);
  addCard("x-quote-gone", quoteGonePost);
  addCard("x-poll", pollPost);
  addCard("x-article", articlePost);
  addCard("x-preview-large", previewLargePost);
  addCard("x-preview-small", previewSmallPost);
  addCard("x-preview-player", previewPlayerPost);
  addCard("x-community-note", communityNotePost);
  addCard("x-sensitive", sensitivePost);
  addCard("x-tap-pic", tapPicPost);
  addCard("x-failed-pic", failedPicPost);
  addCard("x-hostile", hostilePost);
  addCard("gh-issue", ghIssue);
  addCard("gh-pr", ghPr);
  addCard("gh-repo", ghRepo);
  addCard("gh-commit", ghCommit);
  addCard("web-pic", webWithPic);
  addCard("web-plain", webNoPic);
  addCard("face-renewing", webWithPic, {}, { isOld: true, isRenewing: true });
  addCard("scheme-light", fullTextPost, { look: { ...DEFAULT_LOOK, colorScheme: "light", dateFormat: "date" } });
  addCard("scheme-dark", ghIssue, { look: { ...DEFAULT_LOOK, colorScheme: "dark", density: "compact", align: "center" } });
  addCard("paper-sensitive", sensitivePost, { on: "paper" });
  addCard("paper-video", videoPost, { on: "paper" });

  const webRef: CardRef = { id: "web:demo", provider: "web", key: "https://example.org/whales", url: "https://example.org/whales" };
  const ghRef: CardRef = { id: "github:repo:org/secret", provider: "github", key: "repo:org/secret", url: "https://github.com/org/secret" };
  const xRef: CardRef = { id: "x:999", provider: "x", key: "999", url: "https://x.com/oceanlog/status/999" };

  addState("face-loading", webRef, { is: "loading" });
  addState("face-press", webRef, { is: "press" });
  addState("paper-loading", webRef, { is: "loading" }, { on: "paper" });
  addState("paper-press", webRef, { is: "press" }, { on: "paper" });
  addState("problem-gone-x", xRef, { is: "problem", why: "gone" });
  addState("problem-gone-web", webRef, { is: "problem", why: "gone" });
  addState("problem-connect-desk", ghRef, { is: "problem", why: "connect" });
  addState("problem-connect-mobile", ghRef, { is: "problem", why: "connect" });
  addState("problem-offline", webRef, { is: "problem", why: "offline" });
  addState("problem-error", webRef, { is: "problem", why: "error" });
  addState("problem-blocked-url", webRef, { is: "problem", why: "blocked-url" });
  addState("problem-blocked-address", webRef, { is: "problem", why: "blocked-address" });
  addState("problem-blocked-redirect", webRef, { is: "problem", why: "blocked-redirect" });
  addState("problem-excluded-note", webRef, { is: "problem", why: "excluded-note" });

  return { entries, picSignals };
}

export async function start() {
  const asked = new URLSearchParams(location.search);
  const around = pageHost((asked.get("lang") ?? "zh") as "zh" | "en");
  wear(asked.get("theme") ?? "orbit-light", asked.get("size") ?? "16");
  const cardWidth = asked.get("width");
  const place = document.querySelector<HTMLElement>("#place")!;
  if (cardWidth) place.style.setProperty("--demo-width", `${Number(cardWidth)}px`);

  const actions: DemoAction[] = [];
  const { entries } = buildShowcase(actions);
  const only = asked.get("only")?.split(",").filter(Boolean);
  const shown = only?.length ? entries.filter(e => only.includes(e.id)) : entries;
  const ends: (() => void)[] = [];

  for (const item of shown) {
    const slot = document.createElement("section");
    slot.className = "card-demo-slot";
    slot.dataset["demo"] = item.id;
    place.append(slot);
    const mounted = mount(around.host, slot, () => drawCard(item.drawing));
    ends.push(mounted.end);
  }

  Object.assign(window, {
    cardsDemo: {
      errors: around.errors,
      actions,
      speak: around.speak,
      wear,
      end: () => { for (const end of ends) end(); },
    },
  });
}
