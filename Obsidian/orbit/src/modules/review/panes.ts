import { openItem } from "../../contracts/detail.ts";
import { openGitHub } from "../../contracts/forge.ts";
import { listWaiting } from "../../contracts/inbox.ts";
import { openReview, reviewStates, type ReviewRow, type ReviewState } from "../../contracts/review.ts";
import { type Context, type Day, type Key, type Stay } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import {
  ActionRow, asWritten, Button, EmptyState, fill, formatDay, h, list, openDialog, state, StateMark, toast, UnfoldingAction,
  type Child, type Ground, type Life, type Screens, type Words,
} from "../../ui/index.ts";
import { screens } from "../../ui/host.ts";
import { follow } from "./follow.ts";
import type { Names } from "./names.ts";
import { stateMarkOf } from "./page.ts";
import { rowOf, type Reviews } from "./read.ts";

const WORDS = {
  title: ["待审阅的笔记", "Notes under review"],
  listLabel: ["审阅列表", "Review list"],
  prListLabel: ["等待你审阅的拉取请求", "Pull requests waiting for your review"],
  back: ["返回文件列表", "Back to file list"],
  empty: ["这些文件夹里没有正在审阅的笔记。", "No notes under review in these folders."],
  emptySolo: ["没有等你核对的笔记。", "No notes waiting for your check."],
  waitingSolo: ["等待你核对", "Waiting for your check"],
  waitingTeam: ["等你审阅", "Waiting for you"],
  openNote: ["打开笔记", "Open note"],
  openNewTab: ["在新标签页打开", "Open in new tab"],
  openPr: ["打开拉取请求", "Open pull request"],
  when: ["时间", "When"],
  folder: ["文件夹", "Folder"],
  who: ["发起人", "Asked by"],
  moreRows: ["再显示 {count} 篇", "Show {count} more"],
  agentOffer: ["Agent 建议你打开待审阅的笔记列表", "Your agent suggests opening the review list"],
  show: ["查看", "Show"],
} as const satisfies Record<string, Words>;

const STATE_ORDER: Readonly<Record<ReviewState, number>> = {
  waiting: 0,
  revised: 1,
  changed: 2,
  "sent-back": 3,
  approved: 4,
  withdrawn: 5,
};

const PAGE_WINDOW = 60;

export interface AwaitingPullRequest {
  readonly id: string;
  readonly item: Key;
  readonly title: string;
  readonly repository: string;
  readonly number: number;
  readonly updatedAt: string | null;
}

export function formatBadgeCount(count: number): string {
  if (count <= 0) return "";
  return count > 99 ? "99+" : String(count);
}

export function inFolders(path: string | null, folders: readonly string[] | undefined): boolean {
  if (!folders || !folders.length) return true;
  if (!path) return false;
  return folders.some(raw => {
    const folder = raw.replace(/^\/+|\/+$/g, "");
    return !folder || path === folder || path.startsWith(folder + "/");
  });
}

export function filterPaneReviews(
  rows: readonly ReviewRow[],
  folders: readonly string[] | undefined,
  me: string,
  solo: boolean,
): readonly ReviewRow[] {
  const mineWaiting = (row: ReviewRow) => row.waiting && (solo || row.turn.includes(me));
  return rows
    .filter(row => row.state !== "withdrawn" && inFolders(row.path, folders))
    .toSorted((a, b) =>
      Number(mineWaiting(b)) - Number(mineWaiting(a))
      || STATE_ORDER[a.state] - STATE_ORDER[b.state]
      || (b.since ?? "").localeCompare(a.since ?? "")
      || a.title.localeCompare(b.title)
      || a.review.localeCompare(b.review),
    );
}

function folderOf(path: string | null): string {
  if (!path) return "";
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

function parsePrRef(entryId: string, ref?: string): { readonly repository: string; readonly number: number } | null {
  const text = ref || entryId;
  const match = /([\w-]+\/[\w.-]+)#(\d+)/.exec(text);
  if (!match) return null;
  const number = Number(match[2]);
  return Number.isInteger(number) && number > 0 ? { repository: match[1]!, number } : null;
}

export async function readAwaitingPullRequests(stay: Stay): Promise<readonly AwaitingPullRequest[]> {
  if (!stay.may(listWaiting, { of: "waiting", limit: 100 }).yes) return [];
  try {
    const { out } = await stay.call(listWaiting, { of: "waiting", limit: 100 });
    const found: AwaitingPullRequest[] = [];
    for (const row of out.entries) {
      if (row.kind !== "review") continue;
      if (!row.entry.startsWith("forge:") && row.source !== "forge" && !row.entry.includes("pull")) continue;
      const parsed = parsePrRef(row.entry, row.where ?? row.item);
      if (!parsed) continue;
      found.push({
        id: row.entry,
        item: row.item,
        title: row.title,
        repository: parsed.repository,
        number: parsed.number,
        updatedAt: row.since ?? null,
      });
    }
    return found;
  } catch {
    return [];
  }
}

export interface PaneListOptions {
  readonly folders?: readonly string[];
  readonly firstPane?: boolean;
  readonly onExit?: () => void;
}

export interface ReviewPaneController {
  attach(toggle: () => boolean): () => void;
  toggle(): boolean;
}

export function createPaneController(): ReviewPaneController {
  const handlers: (() => boolean)[] = [];
  return {
    attach(toggle) {
      handlers.push(toggle);
      return () => {
        const idx = handlers.indexOf(toggle);
        if (idx >= 0) handlers.splice(idx, 1);
      };
    },
    toggle() {
      const top = handlers.at(-1);
      return top ? top() : false;
    },
  };
}

export function drawReviewPaneList(
  context: Context,
  reads: Reviews,
  names: Names,
  stay: Stay,
  ui: Screens,
  life: Life,
  ground: Ground,
  options: PaneListOptions = {},
): () => Child {
  const rows = state<readonly ReviewRow[]>([]);
  const prs = state<readonly AwaitingPullRequest[]>([]);
  const limit = state(PAGE_WINDOW);
  const solo = stay.workspace.kind === "solo";
  const today = localDay(context.now()) as Day;

  const refresh = async () => {
    const register = await reads.register();
    if (life.ended || stay.signal.aborted) return;
    const all = reads.known(stay, register).map(rowOf);
    rows.value = filterPaneReviews(all, options.folders, stay.me, solo);
    if (options.firstPane !== false) {
      prs.value = await readAwaitingPullRequests(stay);
    }
  };

  life.own(follow(stay, () => { void refresh(); }));
  void refresh();

  const openRow = async (row: ReviewRow, newTab = false) => {
    if (!row.path) return;
    if (newTab) {
      await ui.notes.show(row.path);
    } else if (stay.may(openReview, { path: row.path }).yes) {
      await stay.call(openReview, { path: row.path });
    } else {
      await ui.notes.show(row.path);
    }
  };

  const openPr = async (pr: AwaitingPullRequest) => {
    if (stay.may(openItem, { item: pr.item }).yes) {
      await stay.call(openItem, { item: pr.item });
    } else if (stay.may(openGitHub, {}).yes) {
      await stay.call(openGitHub, {});
    }
  };

  return () => {
    const allRows = rows.value;
    const shown = allRows.slice(0, limit.value);
    const remaining = allRows.length - shown.length;
    const waitingPrs = prs.value;

    return [
      options.onExit
        ? h(ActionRow, { key: "head", label: WORDS.title },
            h(UnfoldingAction, { icon: "arrow-left", label: WORDS.back, onPress: () => { options.onExit!(); } }))
        : null,
      allRows.length > 0
        ? list({
            label: WORDS.listLabel,
            place: "review.panes",
            rows: shown,
            id: one => one.review,
            name: one => one.title,
            empty: solo ? WORDS.emptySolo : WORDS.empty,
            sign: one => h(StateMark, { state: stateMarkOf(one.state), label: [reviewStates[one.state].zh, reviewStates[one.state].en], words: "hidden" }),
            after: one => {
              if (!one.waiting) return null;
              if (solo) return WORDS.waitingSolo;
              return one.turn.includes(stay.me) ? WORDS.waitingTeam : null;
            },
            facts: [
              ...(!solo ? [{
                id: "who",
                name: WORDS.who,
                width: 96,
                draw: (one: ReviewRow) => one.askedBy ? asWritten(stay.say(names.of(one.askedBy.person, one.askedBy.agent))) : null,
              }] : []),
              {
                id: "folder",
                name: WORDS.folder,
                width: 120,
                draw: (one: ReviewRow) => {
                  const f = folderOf(one.path);
                  return f ? asWritten(f) : null;
                },
              },
              {
                id: "when",
                name: WORDS.when,
                width: 84,
                end: true,
                draw: (one: ReviewRow) => {
                  const day = one.due ?? (one.since ? (localDay(Date.parse(one.since)) as Day) : null);
                  if (!day) return null;
                  const lang = ground.host.language.peek();
                  return asWritten(formatDay(day, lang, { base: today, relative: day >= today }));
                },
              },
            ],
            onOpen: (one, newTab) => openRow(one, newTab),
          })
        : h(EmptyState, { key: "empty", reason: solo ? WORDS.emptySolo : WORDS.empty, icon: "check", density: "inline" }),
      remaining > 0
        ? h(Button, {
            key: "more",
            label: fill(WORDS.moreRows, { count: Math.min(remaining, PAGE_WINDOW) }),
            onPress: () => { limit.value = limit.peek() + PAGE_WINDOW; },
          })
        : null,
      waitingPrs.length > 0
        ? list({
            label: WORDS.prListLabel,
            place: "review.pull-requests",
            rows: waitingPrs,
            ...allRows.length > 0 ? { groups: [{ id: "waiting", name: WORDS.prListLabel, more: asWritten(String(waitingPrs.length)) }], group: () => "waiting" } : {},
            id: one => one.id,
            name: one => one.title,
            empty: WORDS.empty,
            sign: () => h(StateMark, { state: "in-review", label: WORDS.openPr, words: "hidden" }),
            facts: [
              { id: "repo", name: WORDS.folder, width: 140, draw: (one: AwaitingPullRequest) => asWritten(`${one.repository}#${one.number}`) },
            ],
            onOpen: one => openPr(one),
          })
        : null,
    ];
  };
}

export function openWaitingOperation(
  context: Context,
  reads: Reviews,
  names: Names,
  controller: ReviewPaneController,
) {
  return {
    async openWaiting(_input: Record<string, never>, eye: { readonly by: { readonly agent?: unknown } }) {
      const ui = context.use(screens);
      const show = () => {
        if (controller.toggle()) return;
        const stay = ui.stay(context.signal);
        openDialog(ui.here, ui.host.life, {
          key: "review.panes.list",
          title: WORDS.title,
          width: "medium",
          start: {},
          surface: "review.open-list",
          draw: form => drawReviewPaneList(context, reads, names, stay, ui, form.layer.life, ui.here, { firstPane: true })(),
        });
      };
      if (eye.by.agent) {
        toast(ui.here, { key: "review.open-list", text: WORDS.agentOffer, action: { label: WORDS.show, onPress: show }, lasting: true, arrives: true });
        return { shown: "offered" as const };
      }
      show();
      return { shown: "here" as const };
    },
  };
}
