import { openItem } from "../../contracts/detail.ts";
import { checkName, createNote } from "../../contracts/document.ts";
import {
  getVersion, keepLook, listVersions, restoreVersion, sources, versionMarks,
  type SourceId, type VersionInfo, type VersionMark,
} from "../../contracts/history.ts";
import { taskModule, tasks } from "../../contracts/task.ts";
import { Refusal, type Draw, type Key, type Name, type Of, type Press } from "../../kernel/index.ts";
import { FileText } from "../../shared/markdown/text.ts";
import { hash } from "../../shared/markdown/units.ts";
import type { Notes } from "../../ui/host.ts";
import {
  ActionRow, AlertBar, asWritten, Button, derived, Diff, Disclosure, EmptyState, FailedState, fill, FilterChip, h, list,
  LoadingState, menu, mount, Page, PersonMark, state, Time, toast,
  type Decision, type Line, type Option, type Passage, type Words,
} from "../../ui/index.ts";
import { diffPassages, highlightChange, locateChangeInNow, type RestorePassage } from "./place.ts";
import {
  analyzeProperties, authorLabelOf, availablePeople, buildDayGroups, buildDisplayRows, copyNoteTitle,
  dayKeyOf, DEFAULT_FILTERS, filterVersions, findUndoKeptId, folderOf, previousVersionOf,
  type CompareMode, type DiffLayout, type DisplayRow, type HistoryFilters, type TimeRange,
} from "./rows.ts";

type ListOut = Of<typeof listVersions.output>;
type SourceStatus = ListOut["sources"][number];
type MarkLoader = {
  readonly code?: ((path: string, signal: AbortSignal) => Promise<readonly VersionMark[]>) | undefined;
  load(): Promise<(path: string, signal: AbortSignal) => Promise<readonly VersionMark[]>>;
};

const KEEP_LAYOUT = "history.diff.layout";
const KEEP_HIDE_PROPS = "history.diff.hideProperties";
const NARROW_PX = 900;

const pair = ({ zh, en }: Name): Words => [zh, en];
const whyOf = (error: unknown): Words =>
  error instanceof Refusal ? pair(error.says) : ["暂时无法完成操作，请重试。", "That did not work. Try again."];

const textVersionOf = (raw: string): string => hash(new FileText(raw).text, 10);

const WORDS = {
  title: ["修改记录", "Note history"],
  back: ["返回列表", "Back"],
  refresh: ["刷新", "Refresh"],
  loadMore: ["加载更多版本", "Load more versions"],
  compareLabel: ["对比方式", "Compare mode"],
  comparePrevious: ["与上一版对比", "With previous"],
  compareNow: ["与当前笔记对比", "With note now"],
  layoutLabel: ["对比排版", "Diff layout"],
  layoutInline: ["单栏", "Inline"],
  layoutSplit: ["双栏", "Split"],
  sinceLastLook: ["上次查看后", "Since last look"],
  hideProps: ["隐藏仅改属性", "Hide property-only"],
  allTime: ["全部时间", "All time"],
  day: ["24 小时内", "Last 24h"],
  week: ["7 天内", "Last 7d"],
  month: ["30 天内", "Last 30d"],
  allPeople: ["全部成员", "Everyone"],
  allSources: ["全部来源", "All sources"],
  restoreWhole: ["恢复这一版", "Restore this version"],
  openAsNew: ["打开为新笔记", "Open as new note"],
  openedAsNew: ["已保存为新笔记“{path}”。", "Opened as a new note: {path}."],
  restored: ["已恢复这一版，先前的内容已在这台设备上保留 30 天。", "Restored this version. What was there is kept on this device for 30 days."],
  undo: ["撤销", "Undo"],
  undone: ["已撤销恢复。", "Restored note reverted."],
  highlight: ["在笔记中高亮", "Highlight in the note"],
  highlighted: ["已在笔记中定位到这处修改。", "Highlighted this change in the note."],
  bringBack: ["恢复这段文字", "Bring back this passage"],
  commentsTitle: ["这个版本上的评论（{n}）", "Comments written on this version ({n})"],
  openThread: ["打开讨论", "Open thread"],
  sourcesTitle: ["历史来源说明（{n}）", "History source status ({n})"],
  sourcesList: ["历史来源", "History sources"],
  taskHistory: ["任务历史", "Task history"],
  noNote: ["请先选择一篇笔记以查看修改记录。", "Choose a note to browse its edit history."],
  emptyList: ["还没有符合条件的修改记录。", "No matching versions yet."],
  clearFilters: ["清除筛选", "Clear filters"],
  propOnly: ["这个版本仅修改了笔记属性：{keys}。", "Only note properties changed in this version: {keys}."],
  propOnlyNoKeys: ["这个版本仅修改了笔记属性。", "Only note properties changed in this version."],
  initialVersion: ["（初始版本）", "(Initial version)"],
  earlierVersion: ["旧版本", "Earlier version"],
  selectedVersion: ["所选版本", "Selected version"],
  currentNote: ["当前笔记", "Current note"],
  versionsList: ["版本列表", "Version history"],
  newBadge: ["新", "New"],
  expand: ["展开", "Expand"],
  collapse: ["收起", "Collapse"],
  timeCol: ["时间", "Time"],
  authorCol: ["作者", "Author"],
  sourceCol: ["来源", "Source"],
} as const satisfies Record<string, Words>;

export interface HistoryViewDeps {
  readonly notes?: () => Notes | undefined;
  readonly readCurrent?: (path: string) => Promise<string | null>;
  readonly isVisible?: (el: HTMLElement) => boolean;
  readonly taskForNote?: (path: string) => Key | null;
}

function readInput(raw: unknown): { readonly path: string; readonly version?: string | undefined } {
  if (typeof raw !== "object" || raw === null) return { path: "" };
  const record = raw as { readonly path?: unknown; readonly version?: unknown };
  return {
    path: typeof record.path === "string" ? record.path : "",
    version: typeof record.version === "string" ? record.version : undefined,
  };
}

function defaultVisible(el: HTMLElement): boolean {
  const doc = el.ownerDocument;
  if (doc?.visibilityState === "hidden") return false;
  return el.isConnected;
}

function readKeptLayout(raw: unknown): DiffLayout {
  return raw === "inline" || raw === "split" ? raw : "auto";
}

export function findNoteTask(stay: Parameters<Draw>[1], path: string): Key | null {
  try {
    if (!stay.isOn(taskModule)) return null;
    for (const row of stay.all(tasks)) {
      const record = row as unknown as { readonly key?: Key; readonly on?: string; readonly path?: string };
      if ((record.path ?? record.on) === path && record.key) return record.key;
    }
  } catch {
    return null;
  }
  return null;
}

export function createHistoryView(deps: HistoryViewDeps = {}): Draw {
  return (screen, stay) => {
    mount(screen, stay, surface => {
      const initial = readInput(screen.input);
      const { host } = surface.ground;
      const isTeam = stay.workspace.kind === "team";

      surface.title(WORDS.title);

      const notePath = state(initial.path);
      const loading = state(false);
      const error = state<Words | null>(null);
      const notice = state<Words | null>(null);
      const versions = state<readonly VersionInfo[]>([]);
      const sourceStates = state<readonly SourceStatus[]>([]);
      const nextCursor = state<string | null>(null);
      const selectedId = state<string | null>(initial.version ?? null);
      const compareMode = state<CompareMode>("previous");
      const layout = state<DiffLayout>(readKeptLayout(host.keep.read(KEEP_LAYOUT)));
      const layoutTab = state<string>(layout.peek() === "inline" ? "inline" : "split");
      const onlyNew = state(false);
      const range = state<TimeRange>("all");
      const person = state<string | null>(null);
      const sourceFilter = state<SourceId | null>(null);
      const hideProperties = state<boolean>(host.keep.read(KEEP_HIDE_PROPS) === true);
      const expandedIds = state<ReadonlySet<string>>(new Set());
      const narrow = state(false);
      const mobileView = state<"list" | "detail">(initial.version ? "detail" : "list");

      const loadedTexts = state<ReadonlyMap<string, string>>(new Map());
      const loadedVersions = state<ReadonlyMap<string, string>>(new Map());
      const currentText = state<string | null>(null);
      const diffLoading = state(false);
      const diffError = state<Words | null>(null);
      const goneNotice = state<{ readonly words: Words; readonly restore: RestorePassage } | null>(null);
      const marks = state<readonly VersionMark[]>([]);
      const restoring = state(false);
      const copying = state(false);
      const taskKey = state<Key | null>(null);

      let latestMarks: { readonly source: SourceId; readonly mark: string }[] = [];
      let seenSentForPath = "";

      const markProviders = surface.items<MarkLoader>(versionMarks);
      const say = (words: Words): string => (host.language.value === "en" ? words[1] : words[0]);

      const persistLayout = (next: DiffLayout) => {
        layout.value = next;
        layoutTab.value = next === "inline" ? "inline" : "split";
        host.keep.write(KEEP_LAYOUT, next);
      };

      const persistHideProperties = (next: boolean) => {
        hideProperties.value = next;
        host.keep.write(KEEP_HIDE_PROPS, next);
      };

      const clearFilters = () => {
        onlyNew.value = DEFAULT_FILTERS.onlyNew;
        range.value = DEFAULT_FILTERS.range;
        person.value = DEFAULT_FILTERS.person;
        sourceFilter.value = DEFAULT_FILTERS.source;
      };

      const tryMarkSeen = async () => {
        const path = notePath.peek();
        if (!path || !latestMarks.length || seenSentForPath === path) return;
        const visible = deps.isVisible ? deps.isVisible(screen.el) : defaultVisible(screen.el);
        if (!visible || surface.life.ended) return;
        seenSentForPath = path;
        try {
          await stay.call(keepLook, { path, marks: latestMarks });
        } catch {
          seenSentForPath = "";
        }
      };

      const readCurrentNote = async (path: string): Promise<string | null> => {
        if (deps.readCurrent) return deps.readCurrent(path);
        const notes = deps.notes?.();
        if (notes) return notes.text(path);
        return null;
      };

      const loadMarks = async (path: string) => {
        const providers = markProviders.peek();
        if (!providers.length || !path) {
          marks.value = [];
          return;
        }
        const collected: VersionMark[] = [];
        await Promise.all(providers.map(async item => {
          try {
            const fn = item.code ?? await item.load();
            if (typeof fn !== "function") return;
            const listFound = await fn(path, screen.signal);
            collected.push(...listFound);
          } catch {
            return;
          }
        }));
        if (!surface.life.ended && notePath.peek() === path) {
          marks.value = collected;
        }
      };

      const loadVersionText = async (path: string, id: string): Promise<string | null> => {
        const existing = loadedTexts.peek().get(id);
        if (existing !== undefined) return existing;
        const { out } = await stay.call(getVersion, { path, version: id });
        if (surface.life.ended) return null;
        const nextTexts = new Map(loadedTexts.peek());
        nextTexts.set(id, out.text);
        loadedTexts.value = nextTexts;
        const nextVersions = new Map(loadedVersions.peek());
        nextVersions.set(id, out.version);
        loadedVersions.value = nextVersions;
        return out.text;
      };

      const loadSelectedDiff = async (id: string | null) => {
        goneNotice.value = null;
        diffError.value = null;
        const path = notePath.peek();
        if (!id || !path) return;
        diffLoading.value = true;
        try {
          const all = versions.peek();
          const prev = previousVersionOf(id, all);
          const reads: Promise<unknown>[] = [loadVersionText(path, id)];
          if (compareMode.peek() === "previous" && prev) {
            reads.push(loadVersionText(path, prev.id));
          } else if (compareMode.peek() === "now") {
            reads.push(readCurrentNote(path).then(text => {
              if (!surface.life.ended) currentText.value = text;
            }));
          }
          await Promise.all(reads);
        } catch (err) {
          if (!surface.life.ended) diffError.value = whyOf(err);
        } finally {
          if (!surface.life.ended) diffLoading.value = false;
        }
      };

      const loadList = async (append = false) => {
        const path = notePath.peek();
        if (!path) return;
        loading.value = true;
        error.value = null;
        try {
          const { out } = await stay.call(listVersions, {
            path,
            ...(append && nextCursor.peek() ? { after: nextCursor.peek()! } : {}),
          });
          if (surface.life.ended) return;
          notePath.value = out.path;
          const merged = append ? [...versions.peek(), ...out.versions] : [...out.versions];
          versions.value = merged;
          sourceStates.value = out.sources;
          nextCursor.value = out.next;

          const firstBySource = new Map<SourceId, string>();
          for (const v of merged) {
            if (!firstBySource.has(v.source)) firstBySource.set(v.source, v.id);
          }
          latestMarks = [...firstBySource.entries()].map(([source, mark]) => ({ source, mark }));

          const liveText = await readCurrentNote(out.path);
          if (!surface.life.ended) currentText.value = liveText;

          taskKey.value = deps.taskForNote ? deps.taskForNote(out.path) : findNoteTask(stay, out.path);

          if (!append) {
            const pick = (selectedId.peek() && merged.some(v => v.id === selectedId.peek()))
              ? selectedId.peek()
              : (merged[0]?.id ?? null);
            selectedId.value = pick;
            void loadMarks(out.path);
            void loadSelectedDiff(pick);
            void tryMarkSeen();
          }
        } catch (err) {
          if (!surface.life.ended) error.value = whyOf(err);
        } finally {
          if (!surface.life.ended) loading.value = false;
        }
      };

      const currentFilters = derived<HistoryFilters>(() => ({
        onlyNew: onlyNew.value,
        range: range.value,
        person: person.value,
        source: sourceFilter.value,
        hideProperties: hideProperties.value,
      }));

      const filteredVersions = derived(() =>
        filterVersions(versions.value, currentFilters.value, host.clock.now(), isTeam));

      const displayRows = derived(() => buildDisplayRows(filteredVersions.value, {
        textVersions: loadedVersions.value,
        marks: marks.value,
        expandedIds: expandedIds.value,
      }));

      const dayGroups = derived(() => buildDayGroups(displayRows.value, host.clock.now()));

      const newCount = derived(() => versions.value.filter(v => v.isNew).length);
      const people = derived(() => isTeam ? availablePeople(versions.value) : []);
      const visibleSources = derived(() => sourceStates.value.filter(s => s.state !== "not-here"));
      const troubledSources = derived(() => sourceStates.value.filter(s => s.state !== "ready" && s.says !== null));

      const selectedVersion = derived(() =>
        versions.value.find(v => v.id === selectedId.value) ?? null);

      const selectedRowMarks = derived(() => {
        const id = selectedId.value;
        if (!id) return [];
        return displayRows.value.find(r => r.id === id)?.marks ?? [];
      });

      const selectRow = (row: DisplayRow) => {
        selectedId.value = row.primary.id;
        if (narrow.peek()) mobileView.value = "detail";
        void loadSelectedDiff(row.primary.id);
      };

      const toggleFold = (id: string) => {
        const next = new Set(expandedIds.peek());
        if (next.has(id)) next.delete(id);
        else next.add(id);
        expandedIds.value = next;
      };

      const openMark = async (press: Press) => {
        try {
          if ("by" in press) {
            await stay.call(press.by, press.input ?? {});
          }
        } catch (err) {
          notice.value = whyOf(err);
        }
      };

      const runOpenAsNew = async () => {
        const target = selectedVersion.peek();
        const path = notePath.peek();
        if (!target || !path || copying.peek()) return;
        const text = loadedTexts.peek().get(target.id);
        if (text === undefined) return;
        copying.value = true;
        notice.value = null;
        try {
          const dir = folderOf(path);
          let title = copyNoteTitle(path, target.at, 0);
          for (let attempt = 0; attempt < 20; attempt += 1) {
            const candidate = copyNoteTitle(path, target.at, attempt);
            const { out } = await stay.call(checkName, { title: candidate, ...(dir ? { path: dir } : {}) });
            if (out.problem !== "taken") {
              title = candidate;
              break;
            }
          }
          const { out } = await stay.call(createNote, {
            title,
            ...(dir ? { path: dir } : {}),
            text,
          });
          if (surface.life.ended) return;
          await deps.notes?.()?.show(out.path);
          toast(surface.ground, { text: fill(WORDS.openedAsNew, { path: out.path }) });
        } catch (err) {
          if (!surface.life.ended) notice.value = whyOf(err);
        } finally {
          if (!surface.life.ended) copying.value = false;
        }
      };

      const runRestore = async (passage?: RestorePassage) => {
        const target = selectedVersion.peek();
        const path = notePath.peek();
        const nowText = currentText.peek();
        if (!target || !path || nowText === null || restoring.peek()) return;
        restoring.value = true;
        notice.value = null;
        try {
          const beforeVersions = versions.peek();
          const since = textVersionOf(nowText);
          const { out } = await stay.call(restoreVersion, {
            path,
            version: target.id,
            since,
            ...(passage ? { passage } : {}),
          });
          if (surface.life.ended) return;
          goneNotice.value = null;
          seenSentForPath = "";
          await loadList(false);
          if (surface.life.ended) return;
          const undoVersionId = findUndoKeptId(beforeVersions, versions.peek());
          toast(surface.ground, {
            key: "history.restore:" + path,
            text: WORDS.restored,
            ...(undoVersionId ? {
              action: {
                label: WORDS.undo,
                onPress: async () => {
                  await stay.call(restoreVersion, { path, version: undoVersionId, since: out.version });
                  if (surface.life.ended) return;
                  toast(surface.ground, { key: "history.restore:" + path, text: WORDS.undone });
                  seenSentForPath = "";
                  await loadList(false);
                },
              },
            } : {}),
          });
        } catch (err) {
          if (!surface.life.ended) notice.value = whyOf(err);
        } finally {
          if (!surface.life.ended) restoring.value = false;
        }
      };

      const onDecidePassage = async (passage: Passage, choice: Decision["choice"]) => {
        if (choice === "after") return;
        await runRestore({
          now: { from: passage.after.from, to: passage.after.from + passage.after.text.length },
          then: { from: passage.before.from, to: passage.before.from + passage.before.text.length },
        });
      };

      const highlightFirstChange = async (beforeText: string, afterText: string) => {
        const path = notePath.peek();
        const nowRaw = currentText.peek();
        if (!path || nowRaw === null) return;
        const hunks = diffPassages(beforeText, afterText);
        const first = hunks[0];
        if (!first) return;
        const location = locateChangeInNow(beforeText, afterText, nowRaw, first);
        const notes = deps.notes?.();
        if (location.is === "gone") {
          goneNotice.value = { words: location.words, restore: location.restore };
          return;
        }
        goneNotice.value = null;
        if (notes) {
          const res = await highlightChange(notes, path, nowRaw, location);
          if (res.highlighted) toast(surface.ground, { text: WORDS.highlighted });
        }
      };

      surface.life.size(screen.el, ({ width }) => {
        narrow.value = width > 0 && width < NARROW_PX;
      });
      if (screen.el.ownerDocument) {
        surface.life.on(screen.el.ownerDocument, "visibilitychange", () => {
          void tryMarkSeen();
        });
      }
      surface.life.effect(() => {
        persistHideProperties(hideProperties.value);
      });
      let compared = compareMode.peek();
      surface.life.effect(() => {
        if (compareMode.value === compared) return;
        compared = compareMode.value;
        void loadSelectedDiff(selectedId.peek());
      });
      surface.life.effect(() => {
        markProviders.value;
        const path = notePath.peek();
        if (path) void loadMarks(path);
      });

      if (initial.path) void loadList(false);

      return () => {
        const path = notePath.value;
        const mode = compareMode.value;
        const curFilters = currentFilters.value;
        const isNarrow = narrow.value;
        const active = selectedVersion.value;
        const all = versions.value;
        const prev = active ? previousVersionOf(active.id, all) : null;
        const activeText = active ? loadedTexts.value.get(active.id) : undefined;
        const prevText = prev ? loadedTexts.value.get(prev.id) : "";
        const nowText = currentText.value;

        const compareOptions: readonly Option[] = [
          { id: "previous", label: WORDS.comparePrevious },
          { id: "now", label: WORDS.compareNow },
        ];
        const layoutOptions: readonly Option[] = [
          { id: "inline", label: WORDS.layoutInline },
          { id: "split", label: WORDS.layoutSplit },
        ];
        const rangeWords: Readonly<Record<TimeRange, Words>> = {
          all: WORDS.allTime, "24h": WORDS.day, "7d": WORDS.week, "30d": WORDS.month,
        };

        /** One of several, chosen in a menu of its own; what is chosen stands beside the ways to compare. */
        const choice = (id: string, label: Words, options: readonly (readonly [string | null, Words])[], chosen: () => string | null, pick: (value: string | null) => void): Line => ({
          id: "history." + id, label, section: "change", onPress: menu(() => options.map(([value, words], order) => ({
            id: "history." + id + "." + (value ?? "all"), label: words, order, checked: chosen() === value, onPress: () => { pick(value); },
          }))),
        });
        const personOf = (key: string) => asWritten(people.value.find(p => p.key === key)?.label ?? key);
        const more = (): readonly Line[] => [
          ...!isNarrow ? [choice("layout", WORDS.layoutLabel, layoutOptions.map(({ id, label }) => [id, label]), () => layoutTab.value, id => { persistLayout(id as DiffLayout); })] : [],
          choice("range", WORDS.timeCol, (Object.keys(rangeWords) as TimeRange[]).map(id => [id, rangeWords[id]]), () => range.value, id => { range.value = id as TimeRange; }),
          ...isTeam && people.value.length ? [choice("person", WORDS.authorCol, [[null, WORDS.allPeople], ...people.value.map(({ key }) => [key, personOf(key)] as const)], () => person.value, id => { person.value = id; })] : [],
          ...visibleSources.value.length >= 2 ? [choice("source", WORDS.sourceCol, [[null, WORDS.allSources], ...visibleSources.value.map(({ source }) => [source, pair(sources[source])] as const)], () => sourceFilter.value, id => { sourceFilter.value = id as SourceId | null; })] : [],
        ];
        const counts = [
          curFilters.range !== "all" && h(FilterChip, { key: "range", label: rangeWords[curFilters.range], onRemove: () => { range.value = "all"; } }),
          curFilters.person !== null && h(FilterChip, { key: "person", label: personOf(curFilters.person), onRemove: () => { person.value = null; } }),
          curFilters.source !== null && h(FilterChip, { key: "source", label: pair(sources[curFilters.source]), onRemove: () => { sourceFilter.value = null; } }),
          newCount.value > 0 && h(FilterChip, { key: "new", label: WORDS.sinceLastLook, count: newCount.value, on: onlyNew }),
          h(FilterChip, { key: "props", label: WORDS.hideProps, on: hideProperties }),
        ];

        const renderDetail = () => {
          if (!active) return [h(EmptyState, { key: "empty", reason: WORDS.emptyList, density: "inline" })];
          if (diffLoading.value) return [h(LoadingState, { key: "loading", label: WORDS.title })];
          if (diffError.value) {
            return [h(FailedState, {
              key: "failed",
              cause: diffError.value,
              retry: { label: WORDS.refresh, onPress: () => void loadSelectedDiff(active.id) },
            })];
          }
          if (activeText === undefined) return [h(LoadingState, { key: "waiting", label: WORDS.title })];

          const isCompareNow = mode === "now" && nowText !== null;
          const rawBefore = isCompareNow ? activeText : (prevText ?? "");
          const rawAfter = isCompareNow ? nowText : activeText;
          const analysis = analyzeProperties(rawBefore, rawAfter);
          const showPropOnly = curFilters.hideProperties && analysis.propertiesOnly;
          const diffBefore = curFilters.hideProperties ? analysis.beforeBody : rawBefore;
          const diffAfter = curFilters.hideProperties ? analysis.afterBody : rawAfter;
          const activeMarks = selectedRowMarks.value;
          const propKeys = analysis.changedKeys.join(", ");

          const primaryActions = h(ActionRow, {
            key: "acts",
            label: WORDS.title,
            end: nowText !== null ? h(Button, {
              label: WORDS.restoreWhole,
              icon: "rotate-ccw",
              tone: "main",
              blocked: restoring.value ? WORDS.restoreWhole : undefined,
              onPress: () => void runRestore(),
            }) : undefined,
          },
            isNarrow && h(Button, { label: WORDS.back, icon: "arrow-left", onPress: () => { mobileView.value = "list"; } }),
            nowText !== null && !isCompareNow && h(Button, {
              label: WORDS.highlight,
              icon: "search",
              onPress: () => void highlightFirstChange(rawBefore, rawAfter),
            }),
            h(Button, {
              label: WORDS.openAsNew,
              icon: "file-plus-2",
              blocked: copying.value ? WORDS.openAsNew : undefined,
              onPress: () => void runOpenAsNew(),
            }));

          return [
            !isNarrow && primaryActions,
            goneNotice.value && h(AlertBar, {
              key: "gone",
              tone: "warn",
              text: goneNotice.value.words,
              exits: [{ label: WORDS.bringBack, onPress: () => void runRestore(goneNotice.value!.restore) }],
            }),
            activeMarks.length > 0 && h(Disclosure, {
              key: "marks",
              place: "history.comments",
              label: fill(WORDS.commentsTitle, { n: activeMarks.length }),
              folds: [{
                id: "comments",
                says: fill(WORDS.commentsTitle, { n: activeMarks.length }),
                draw: () => list<VersionMark>({
                  label: fill(WORDS.commentsTitle, { n: activeMarks.length }),
                  place: "history.comments.list",
                  rows: activeMarks,
                  id: (mark, ..._rest) => mark.at + ":" + (mark.version ?? ""),
                  name: mark => say(pair(mark.words)),
                  facts: [{ id: "at", name: WORDS.timeCol, width: 96, end: true, draw: mark => h(Time, { at: mark.at }) }],
                  actions: mark => [{
                    id: "open",
                    icon: mark.icon,
                    label: WORDS.openThread,
                    onPress: () => void openMark(mark.opens),
                  }],
                  empty: null,
                }),
              }],
            }),
            showPropOnly
              ? h(EmptyState, {
                key: "prop-only",
                density: "inline",
                reason: propKeys ? fill(WORDS.propOnly, { keys: propKeys }) : WORDS.propOnlyNoKeys,
              })
              : h(Diff, {
                key: "diff:" + active.id + ":" + mode + ":" + layout.value,
                before: diffBefore,
                after: diffAfter,
                names: isCompareNow
                  ? { before: WORDS.earlierVersion, after: WORDS.currentNote }
                  : { before: prev ? WORDS.earlierVersion : WORDS.initialVersion, after: WORDS.selectedVersion },
                ...(isCompareNow ? { decide: onDecidePassage } : {}),
              }),
          ];
        };

        const versionList = list<DisplayRow>({
          label: WORDS.versionsList,
          place: "history.versions",
          rows: displayRows.value,
          group: row => dayKeyOf(row.primary.at),
          groups: dayGroups.value,
          id: row => row.id,
          name: row => {
            const parts: string[] = [];
            const who = authorLabelOf(row.primary.by);
            if (who) parts.push(who);
            parts.push(say(pair(sources[row.primary.source])));
            if (row.primary.message) parts.push(row.primary.message);
            return parts.join(" · ");
          },
          sign: row => row.primary.by ? h(PersonMark, { name: authorLabelOf(row.primary.by) || "?", seal: true }) : null,
          unread: row => row.hasNew,
          onOpen: row => selectRow(row),
          after: row => {
            const parts: string[] = [];
            if (row.hasNew) parts.push(say(WORDS.newBadge));
            if (row.folded.length) parts.push("+" + row.folded.length);
            if (row.marks.length) parts.push(String(row.marks.length));
            return parts.length ? parts.join(" · ") : null;
          },
          facts: [{ id: "at", name: WORDS.timeCol, width: 84, end: true, draw: row => h(Time, { at: row.primary.at }) }],
          actions: row => row.folded.length
            ? [{
              id: "fold",
              icon: row.expanded ? "chevron-up" : "chevron-down",
              label: row.expanded ? WORDS.collapse : WORDS.expand,
              onPress: () => toggleFold(row.id),
            }]
            : [],
          empty: h(EmptyState, {
            reason: WORDS.emptyList,
            kind: "filtered",
            density: "inline",
            primary: { label: WORDS.clearFilters, onPress: clearFilters },
          }),
        });

        const sourceDisclosure = troubledSources.value.length > 0 && h(Disclosure, {
          key: "sources",
          place: "history.sources",
          label: fill(WORDS.sourcesTitle, { n: troubledSources.value.length }),
          folds: [{
            id: "sources",
            says: fill(WORDS.sourcesTitle, { n: troubledSources.value.length }),
            draw: () => list<SourceStatus>({
              label: WORDS.sourcesList,
              place: "history.sources.list",
              rows: troubledSources.value,
              id: entry => entry.source,
              name: entry => say(pair(sources[entry.source])),
              more: entry => entry.says ? pair(entry.says) : null,
              facts: [],
              empty: null,
            }),
          }],
        });

        const headTools = [
          ...taskKey.value ? [{ id: "history.task", label: WORDS.taskHistory, icon: "list-checks", onPress: () => void stay.call(openItem, { item: taskKey.value!, at: "history" }) }] : [],
          { id: "history.refresh", label: WORDS.refresh, icon: "refresh-cw", onPress: () => void loadList(false) },
        ];

        const showListOnly = isNarrow && mobileView.value === "list";
        const showDetailOnly = isNarrow && mobileView.value === "detail";
        const mobileFoot = showDetailOnly && active && activeText !== undefined && !diffLoading.value && !diffError.value
          ? h(ActionRow, {
            label: WORDS.title,
            end: nowText !== null ? h(Button, {
              label: WORDS.restoreWhole,
              icon: "rotate-ccw",
              tone: "main",
              blocked: restoring.value ? WORDS.restoreWhole : undefined,
              onPress: () => void runRestore(),
            }) : undefined,
          },
            h(Button, { label: WORDS.back, icon: "arrow-left", onPress: () => { mobileView.value = "list"; } }),
            h(Button, {
              label: WORDS.openAsNew,
              icon: "file-plus-2",
              blocked: copying.value ? WORDS.openAsNew : undefined,
              onPress: () => void runOpenAsNew(),
            }))
          : undefined;

        return h(Page, {
          title: path ? asWritten(path) : WORDS.title,
          tools: headTools, wide: true,
          ...(path && !error.value ? { views: { label: WORDS.compareLabel, value: compareMode, options: compareOptions }, counts, more } : {}),
          ...(!isNarrow && path && !error.value && (!loading.value || all.length > 0) ? { margin: [versionList, nextCursor.value ? h(Button, { key: "more", label: WORDS.loadMore, onPress: () => void loadList(true) }) : null] } : {}),
          ...(mobileFoot ? { foot: mobileFoot } : {}),
        },
        !path
          ? h(EmptyState, { reason: WORDS.noNote })
          : error.value
            ? h(FailedState, { cause: error.value, retry: { label: WORDS.refresh, onPress: () => void loadList(false) } })
            : [
              notice.value && h(AlertBar, { key: "notice", tone: "warn", text: notice.value }),
              sourceDisclosure,
              loading.value && !all.length
                ? h(LoadingState, { key: "initial-loading", label: WORDS.title })
                : showListOnly
                  ? [versionList, nextCursor.value ? h(Button, { key: "more", label: WORDS.loadMore, onPress: () => void loadList(true) }) : null]
                  : showDetailOnly || !isNarrow
                    ? renderDetail()
                    : [versionList],
            ]);
      };
    });
  };
}

export const drawHistory: Draw = createHistoryView();
export default drawHistory;
