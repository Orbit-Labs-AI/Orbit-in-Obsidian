import { openItem } from "../../contracts/detail.ts";
import { checkName, createNote } from "../../contracts/document.ts";
import {
  getVersion, keepLook, listVersions, restoreVersion, sources, versionMarks,
  type SourceId, type VersionInfo, type VersionMark,
} from "../../contracts/history.ts";
import { taskModule, tasks, type Task, type FileKey } from "../../contracts/task.ts";
import { Refusal, type Draw, type Key, type Name, type Of, type Press } from "../../kernel/index.ts";
import { FileText } from "../../shared/markdown/text.ts";
import { textVersionOf } from "./texts.ts";
import { WORDS } from "./view-words.ts";
import type { Notes } from "../../ui/host.ts";
import {
  ActionRow, AlertBar, asWritten, Button, derived, Diff, Disclosure, EmptyState, FailedState, fill, FilterChip, h, Icon, list,
  LoadingState, choiceMenu, mount, Page, PersonMark, state, Time, toast, UnfoldingAction,
  type Decision, type Line, type ListProps, type Option, type Passage, type Words,
} from "../../ui/index.ts";
import { diffPassages, highlightChange, locateChangeInNow, restorePassage, type RestorePassage } from "./place.ts";
import {
  analyzeProperties, authorLabelOf, availablePeople, buildDayGroups, buildDisplayRows, clockOf, copyNoteTitle,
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
  error instanceof Refusal ? pair(error.says) : ["暂时无法完成操作，请重试。", "Could not complete this action. Try again."];

interface HistoryViewDeps {
  readonly notes: () => Notes | undefined;
  readonly fileKeys: (path: string, stay: Parameters<Draw>[1]) => readonly FileKey[];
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

export function findNoteTask(rows: Iterable<Pick<Task, "key" | "home">>, files: readonly FileKey[]): Key | null {
  for (const { home, key } of rows) {
    if (home?.as === "note" && files.includes(home.file)) return key;
  }
  return null;
}

export function versionColumns(say: (words: Words) => string): Pick<ListProps<DisplayRow>, "name" | "more" | "sign" | "unread" | "facts"> {
  return {
    name: ({ primary }) => primary.message || authorLabelOf(primary.by) || say(pair(sources[primary.source])),
    sign: ({ primary }) => {
      const name = authorLabelOf(primary.by);
      return name ? h(PersonMark, { name, words: "none" }) : h(Icon, { name: primary.source === "git" ? "git-commit" : "history" });
    },
    more: ({ primary, hasNew, folded }) => {
      const { message, by, source } = primary, who = authorLabelOf(by);
      const parts = [
        message && who, (message || who) && say(pair(sources[source])), hasNew && say(WORDS.newBadge),
        folded.length > 0 && say(fill(["另 {n} 版", "{n} more"], { n: folded.length })),
      ];
      return parts.filter(Boolean).join(say(["，", ", "]));
    },
    unread: row => row.hasNew,
    facts: [{ id: "at", name: WORDS.timeCol, width: 48, end: true, draw: row => asWritten(clockOf(row.primary.at)) }],
  };
}

export function createHistoryView(deps: HistoryViewDeps): Draw {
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
        const visible = defaultVisible(screen.el);
        if (!visible || surface.life.ended) return;
        seenSentForPath = path;
        try {
          await stay.call(keepLook, { path, marks: latestMarks });
        } catch {
          seenSentForPath = "";
        }
      };

      const readCurrentNote = async (path: string): Promise<string | null> => {
        const text = await deps.notes()?.text(path);
        return text == null ? null : new FileText(text).text;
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
            path, most: 20,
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

          const keys = deps.fileKeys(out.path, stay);
          taskKey.value = keys.length && stay.isOn(taskModule) ? findNoteTask(stay.all(tasks), keys) : null;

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
          await deps.notes()?.show(out.path);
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

      const highlightFirstChange = async (beforeText: string, afterText: string) => {
        const path = notePath.peek();
        const nowRaw = currentText.peek();
        if (!path || nowRaw === null) return;
        const hunks = diffPassages(beforeText, afterText);
        const first = hunks[0];
        if (!first) return;
        const location = locateChangeInNow(beforeText, afterText, nowRaw, first);
        const notes = deps.notes();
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
          id: "history." + id, label, section: "change", onPress: choiceMenu(label, options, ([value, words], order) => ({
            id: "history." + id + "." + (value ?? "all"), label: words, order, checked: chosen() === value, onPress: () => { pick(value); },
          })),
        });
        const personOf = (key: string) => asWritten(people.value.find(p => p.key === key)?.label ?? key);
        const more = (): readonly Line[] => [
          ...!isNarrow ? [choice("layout", WORDS.layoutLabel, layoutOptions.map(({ id, label }) => [id, label]), () => layoutTab.value, id => { persistLayout(id as DiffLayout); })] : [],
          { id: "history.props", label: WORDS.hideProps, section: "change", checked: hideProperties.value, onPress: () => { persistHideProperties(!hideProperties.peek()); } },
          ...isNarrow && mobileView.value === "detail" && activeText !== undefined ? [{ id: "history.open-as-new", icon: "file-plus-2", label: WORDS.openAsNew, section: "open" as const, onPress: () => void runOpenAsNew() }] : [],
          { id: "history.refresh", icon: "refresh-cw", label: WORDS.refresh, section: "open", onPress: () => void loadList(false) },
          choice("range", WORDS.timeCol, (Object.keys(rangeWords) as TimeRange[]).map(id => [id, rangeWords[id]]), () => range.value, id => { range.value = id as TimeRange; }),
          ...isTeam && people.value.length ? [choice("person", WORDS.authorCol, [[null, WORDS.allPeople], ...people.value.map(({ key, label }) => [key, asWritten(label)] as const)], () => person.value, id => { person.value = id; })] : [],
          ...visibleSources.value.length >= 2 ? [choice("source", WORDS.sourceCol, [[null, WORDS.allSources], ...visibleSources.value.map(({ source }) => [source, pair(sources[source])] as const)], () => sourceFilter.value, id => { sourceFilter.value = id as SourceId | null; })] : [],
        ];
        const counts = [
          curFilters.range !== "all" && h(FilterChip, { key: "range", label: rangeWords[curFilters.range], onRemove: () => { range.value = "all"; } }),
          curFilters.person !== null && h(FilterChip, { key: "person", label: personOf(curFilters.person), onRemove: () => { person.value = null; } }),
          curFilters.source !== null && h(FilterChip, { key: "source", label: pair(sources[curFilters.source]), onRemove: () => { sourceFilter.value = null; } }),
          newCount.value > 0 && h(FilterChip, { key: "new", label: WORDS.sinceLastLook, count: newCount.value, on: onlyNew }),
          hideProperties.value && h(FilterChip, { key: "props", label: WORDS.hideProps, onRemove: () => { persistHideProperties(false); } }),
        ];

        /** A side pane has room for the way back and the one act; the rest stands in the menu of the page. */
        const asNew = { label: WORDS.openAsNew, icon: "file-plus-2", blocked: copying.value ? WORDS.openAsNew : undefined, onPress: () => void runOpenAsNew() };
        const primaryActions = (before: string, after: string) => h(ActionRow, {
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
          isNarrow && h(UnfoldingAction, { label: WORDS.back, icon: "arrow-left", onPress: () => { mobileView.value = "list"; } }),
          !isNarrow && nowText !== null && mode !== "now" && h(Button, {
            label: WORDS.highlight,
            icon: "locate",
            onPress: () => void highlightFirstChange(before, after),
          }),
          !isNarrow && h(Button, asNew));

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

          return [
            !isNarrow && primaryActions(rawBefore, rawAfter),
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
                ...(isCompareNow ? {
                  decide: async (passage: Passage, choice: Decision["choice"]) => {
                    if (choice === "before") return runRestore(restorePassage(passage, rawBefore.length - diffBefore.length, rawAfter.length - diffAfter.length));
                  },
                } : {}),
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
          ...versionColumns(say),
          onOpen: row => selectRow(row),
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

        const headTools = taskKey.value ? [{ id: "history.task", label: WORDS.taskHistory, icon: "list-checks", onPress: () => void stay.call(openItem, { item: taskKey.value!, at: "history" }) }] : [];

        const showListOnly = isNarrow && mobileView.value === "list";
        const showDetailOnly = isNarrow && mobileView.value === "detail";
        const mobileFoot = showDetailOnly && active && activeText !== undefined && !diffLoading.value && !diffError.value
          ? primaryActions(prevText ?? "", activeText) : undefined;
        return h(Page, {
          title: path ? asWritten(path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "")) : WORDS.title,
          ...(path?.includes("/") ? { beside: asWritten(path.slice(0, path.lastIndexOf("/"))) } : {}),
          tools: headTools,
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
              loading.value && !all.length
                ? h(LoadingState, { key: "initial-loading", label: WORDS.title })
                : showListOnly
                  ? [versionList, nextCursor.value ? h(Button, { key: "more", label: WORDS.loadMore, onPress: () => void loadList(true) }) : null]
                  : showDetailOnly || !isNarrow
                    ? renderDetail()
                    : [versionList],
              !showDetailOnly && (!loading.value || all.length > 0) && sourceDisclosure,
            ]);
      };
    });
  };
}
