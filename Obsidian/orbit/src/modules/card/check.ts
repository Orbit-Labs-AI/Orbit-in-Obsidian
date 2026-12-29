import {
  checkCards,
  fetchOnline,
  namedLinks,
  showIn,
  showInArchive,
  type PathExclusion,
} from "../../contracts/card.ts";
import type { Web } from "../../contracts/services.ts";
import { updateSettings, type Context, type Of, type Speaker, type Words } from "../../kernel/index.ts";
import { protectedLines, readLines } from "../../shared/markdown/link-line.ts";
import { isCard, parseLinkLine, postIdOf, shouldSkipPath } from "./links.ts";
import { resolveCard } from "./sources.ts";
import type { FailureEntry } from "./store.ts";

type CheckOutput = Of<NonNullable<typeof checkCards.output>>;
export type CardFinding = CheckOutput["findings"][number];

const MAX_FINDINGS = 50;
const ANY_HTTP_URL = /https?:\/\/\S+/i;

export interface CheckDeps {
  readonly setting: Context["setting"];
  readonly workspace: () => Context["workspace"];
  readonly canEditTeam: (turn: Speaker) => boolean;
  readonly webChannel: () => Web | null;
  readonly exclusions: () => readonly PathExclusion[];
  readonly failureOf: (refId: string) => FailureEntry | undefined;
  readonly cachedOf: (refId: string) => boolean;
  readonly readNote: (file: string, turn: Speaker) => Promise<{ readonly path: string; readonly text: string }>;
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return url.slice(0, 60);
  }
};

const formatLines = (lines: readonly number[], lang: "zh" | "en"): string => {
  const shown = lines.slice(0, 5);
  const more = lines.length - shown.length;
  if (lang === "zh") {
    const joined = shown.join("、");
    return more > 0 ? `第 ${joined} 等 ${lines.length} 行` : `第 ${joined} 行`;
  }
  if (shown.length === 1) return `line ${shown[0]}`;
  const joined = shown.join(", ");
  return more > 0 ? `lines ${joined} (+${more} more)` : `lines ${joined}`;
};

const failureSays = (line: number, host: string, fail: FailureEntry): Words => {
  if (fail.state === "refused") {
    if (fail.reason === "blocked-address") {
      return {
        zh: `第 ${line} 行的链接指向本地或私有网络地址，已被安全策略拒绝（${host}）。`,
        en: `The link on line ${line} points to a local or private network address and was refused (${host}).`,
      };
    }
    if (fail.reason === "blocked-redirect") {
      return {
        zh: `第 ${line} 行的链接跳转到了不安全或私有地址，已被安全策略拒绝（${host}）。`,
        en: `The link on line ${line} redirected to an unsafe or private address and was refused (${host}).`,
      };
    }
    return {
      zh: `第 ${line} 行的链接已被拒绝加载（${host}）。`,
      en: `The link on line ${line} was refused (${host}).`,
    };
  }
  if (fail.state === "gone") {
    return {
      zh: `第 ${line} 行的页面不存在或无法访问（${host}）。`,
      en: `The site returned not found or denied access for the link on line ${line} (${host}).`,
    };
  }
  if (fail.state === "connect") {
    return {
      zh: `第 ${line} 行的私有 GitHub 链接需要连接 GitHub 后才能显示（${host}）。`,
      en: `The private GitHub link on line ${line} needs a GitHub connection (${host}).`,
    };
  }
  return {
    zh: `第 ${line} 行的网站拒绝了请求或暂时无法连接（${host}）。`,
    en: `The site refused or could not answer the request for the link on line ${line} (${host}).`,
  };
};

export function makeCheckCards(deps: CheckDeps) {
  return async ({ note }: { readonly note?: string }, turn: Speaker): Promise<CheckOutput> => {
    const findings: CardFinding[] = [];
    const push = (item: CardFinding) => {
      if (findings.length < MAX_FINDINGS) findings.push(item);
    };

    const mode = deps.setting(showIn);
    if (mode === "off") {
      push({
        id: "show-in-off",
        fine: false,
        says: { zh: "链接不显示为卡片。", en: "Links don't appear as cards." },
        fix: {
          operation: updateSettings.id,
          input: { set: { [showIn.id]: "both" }, for: "person" },
          name: { zh: "显示为卡片", en: "Show them as cards" },
        },
      });
    } else if (mode === "reading") {
      push({
        id: "show-in",
        fine: true,
        says: { zh: "链接只在阅读视图中显示为卡片。", en: "Links appear as cards only in Reading view." },
      });
    } else if (mode === "preview") {
      push({
        id: "show-in",
        fine: true,
        says: { zh: "链接只在实时预览中显示为卡片。", en: "Links appear as cards only in Live Preview." },
      });
    } else {
      push({
        id: "show-in",
        fine: true,
        says: { zh: "链接在实时预览和阅读视图中都显示为卡片。", en: "Links appear as cards in Live Preview and Reading view." },
      });
    }

    const allowOnline = deps.setting(fetchOnline);
    const channel = deps.webChannel();
    if (!allowOnline) {
      push({
        id: "fetch-offline",
        fine: false,
        says: {
          zh: "这台设备不自动联网加载链接卡片，需要点按卡片或允许联网。",
          en: "This device stays offline for link cards until you press a card or go online.",
        },
        fix: {
          operation: updateSettings.id,
          input: { set: { [fetchOnline.id]: true }, for: "device" },
          name: { zh: "允许联网", en: "Go online" },
        },
      });
    } else if (!channel) {
      push({
        id: "web-unavailable",
        fine: false,
        says: { zh: "这台设备当前无法联网加载链接卡片。", en: "This device cannot reach the web for link cards right now." },
      });
    } else if (!channel.online) {
      push({
        id: "network-offline",
        fine: false,
        says: {
          zh: "这台设备当前处于离线状态，只有已保存的链接卡片会显示。",
          en: "This device is currently offline, so only link cards already kept appear.",
        },
      });
    } else {
      push({
        id: "online",
        fine: true,
        says: { zh: "这台设备可以联网加载链接卡片。", en: "This device can fetch link cards online." },
      });
    }

    if (!note) return { findings };

    const loaded = await deps.readNote(note, turn);
    const notePath = loaded.path;
    if (deps.exclusions().some(fn => fn(notePath))) {
      push({
        id: "excluded-note",
        fine: false,
        says: {
          zh: "这篇笔记在已排除的文件夹里，链接不会显示为卡片。",
          en: "This note is in an excluded folder, so its links stay plain.",
        },
      });
      return { findings };
    }

    if (shouldSkipPath(notePath, { skipArchive: true }) && !deps.setting(showInArchive)) {
      const team = deps.workspace().kind === "team";
      const writable = !team || deps.canEditTeam(turn);
      push({
        id: "archived-note",
        fine: false,
        says: writable
          ? {
              zh: "这篇笔记在归档文件夹里，而“归档笔记中也显示卡片”已关闭。",
              en: "This note is in an archive folder and “Show cards in archived notes” is off.",
            }
          : {
              zh: "这篇笔记在归档文件夹里，归档笔记中不显示卡片（这项设置只能由维护者修改）。",
              en: "This note is in an archive folder, where link cards are off (only a maintainer can change this).",
            },
        ...(writable
          ? {
              fix: {
                operation: updateSettings.id,
                input: { set: { [showInArchive.id]: true }, for: team ? "team" : "person" },
                name: { zh: "归档笔记中也显示卡片", en: "Show cards in archived notes" },
              },
            }
          : {}),
      });
      return { findings };
    }

    push({
      id: "note-included",
      fine: true,
      says: { zh: "这篇笔记不在归档或排除的文件夹里。", en: "This note is neither archived nor excluded." },
    });

    const rows = readLines(loaded.text);
    const blocked = protectedLines(loaded.text, rows.length, rows);
    const named = deps.setting(namedLinks);

    const refusedFindings: CardFinding[] = [];
    const notAloneLines: number[] = [];
    const protectedLinesFound: number[] = [];
    const nocardLines: number[] = [];
    const namedXLines: number[] = [];
    const needsCardTitleLines: number[] = [];
    const blockedUrlLines: number[] = [];
    const pressLines: number[] = [];
    let validCardCount = 0;

    for (let i = 0; i < rows.length; i += 1) {
      const raw = rows[i]!.text;
      const source = i === 0 && raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
      const lineNo = i + 1;
      if (blocked[i]) {
        if (ANY_HTTP_URL.test(source)) protectedLinesFound.push(lineNo);
        continue;
      }
      const parsed = parseLinkLine(source);
      if (!parsed) {
        if (ANY_HTTP_URL.test(source)) notAloneLines.push(lineNo);
        continue;
      }
      if (parsed.title === "nocard") {
        nocardLines.push(lineNo);
        continue;
      }
      if (!isCard(parsed, named)) {
        if (postIdOf(parsed.url) && !parsed.bare) namedXLines.push(lineNo);
        else needsCardTitleLines.push(lineNo);
        continue;
      }
      const ref = resolveCard(parsed.url, parsed.title === "card");
      if (!ref) {
        blockedUrlLines.push(lineNo);
        continue;
      }
      validCardCount += 1;
      const fail = deps.failureOf(ref.id);
      if (fail) {
        refusedFindings.push({
          id: `${fail.state}:${lineNo}`,
          fine: false,
          says: failureSays(lineNo, hostOf(parsed.url), fail),
        });
      } else if (channel?.needsPress && !deps.cachedOf(ref.id)) {
        pressLines.push(lineNo);
      }
    }

    for (const item of refusedFindings) push(item);

    if (notAloneLines.length > 0) {
      push({
        id: "not-alone",
        fine: false,
        says: {
          zh: `${formatLines(notAloneLines, "zh")}的链接没有单独成行，只有单独占一行的链接才会显示为卡片。`,
          en: `The link on ${formatLines(notAloneLines, "en")} is not alone on its line; only a link standing alone on its line appears as a card.`,
        },
      });
    }

    if (namedXLines.length > 0) {
      push({
        id: "named-links-off",
        fine: false,
        says: {
          zh: `${formatLines(namedXLines, "zh")}的带标题 X 链接未转为卡片，因为“带标题链接也转卡片”已关闭。`,
          en: `The named X link on ${formatLines(namedXLines, "en")} stays a text link because “Turn named links into cards” is off.`,
        },
        fix: {
          operation: updateSettings.id,
          input: { set: { [namedLinks.id]: true }, for: "person" },
          name: { zh: "带标题链接也转卡片", en: "Turn named links into cards" },
        },
      });
    }

    if (nocardLines.length > 0) {
      push({
        id: "marked-nocard",
        fine: false,
        says: {
          zh: `${formatLines(nocardLines, "zh")}的链接带有 "nocard" 标记，因此只显示为普通链接。`,
          en: `The link on ${formatLines(nocardLines, "en")} carries the nocard title, so it stays a plain link.`,
        },
      });
    }

    if (needsCardTitleLines.length > 0) {
      push({
        id: "needs-card-title",
        fine: false,
        says: {
          zh: `${formatLines(needsCardTitleLines, "zh")}的网页或 GitHub 链接缺少 "card" 标题，因此保持为普通链接。`,
          en: `The web or GitHub link on ${formatLines(needsCardTitleLines, "en")} has no card title, so it stays a plain link.`,
        },
      });
    }

    if (blockedUrlLines.length > 0) {
      push({
        id: "blocked-url",
        fine: false,
        says: {
          zh: `${formatLines(blockedUrlLines, "zh")}的链接不是公开 HTTPS 地址，无法显示为卡片。`,
          en: `The link on ${formatLines(blockedUrlLines, "en")} is not a public HTTPS address and cannot become a card.`,
        },
      });
    }

    if (protectedLinesFound.length > 0) {
      push({
        id: "inside-protected",
        fine: false,
        says: {
          zh: `${formatLines(protectedLinesFound, "zh")}的链接位于代码块、公式、注释或笔记属性中，不会转为卡片。`,
          en: `The link on ${formatLines(protectedLinesFound, "en")} is inside code, math, a comment or note properties, where links stay plain.`,
        },
      });
    }

    if (pressLines.length > 0) {
      push({
        id: "waits-for-press",
        fine: false,
        says: {
          zh: `这台设备上需要点按链接卡片才会加载（${formatLines(pressLines, "zh")}）。`,
          en: `On this device, press a link card to load it (${formatLines(pressLines, "en")}).`,
        },
      });
    }

    const hasProblem = findings.some(f => !f.fine);
    if (!hasProblem) {
      if (validCardCount > 0) {
        push({
          id: "links-ok",
          fine: true,
          says: {
            zh: `这篇笔记里有 ${validCardCount} 个有效的链接卡片，未发现问题。`,
            en: `This note has ${validCardCount} valid link ${validCardCount === 1 ? "card" : "cards"} with no issues found.`,
          },
        });
      } else {
        push({
          id: "no-links",
          fine: false,
          says: {
            zh: "这篇笔记里没有可以变成卡片的网页链接。",
            en: "This note has no web links that can become cards.",
          },
        });
      }
    }

    return { findings };
  };
}
