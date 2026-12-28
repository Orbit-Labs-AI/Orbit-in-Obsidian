import { createElement, createRef } from "preact";
import { component, state, type Child } from "../../component.ts";
import { Icon } from "../../icon.ts";
import { composing } from "../../layers.ts";
import { s } from "../../schema.ts";
import { asWritten, fill, inLanguage, type Words } from "../../words.ts";
import { Chip } from "../chip/chip.ts";
import { EmptyState } from "../empty-state/empty-state.ts";
import { FilterChip } from "../filter-chip/filter-chip.ts";
import { LoadingState } from "../loading-state/loading-state.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import { matchCandidate, splitHighlight, type HighlightRange, type MatchResult, type SearchCandidate } from "./search.ts";

const NARROW_PX = 680;

export type RailScope = "team" | "person" | "device";

export type RailItem = {
  readonly id: string;
  readonly label: Words;
  readonly summary?: Words | undefined;
  readonly keywords?: readonly string[] | undefined;
  readonly symptoms?: readonly Words[] | undefined;
  readonly scope?: RailScope | undefined;
  readonly modified?: boolean | undefined;
  readonly locked?: Words | undefined;
  readonly advanced?: boolean | undefined;
  readonly onReset?: (() => unknown) | undefined;
  readonly draw: (context: { readonly highlighted: boolean }) => Child;
};

export type RailOff = {
  readonly reason: Words;
  readonly detail?: Words | undefined;
  readonly enableLabel?: Words | undefined;
  readonly onEnable?: (() => unknown) | undefined;
  readonly locked?: Words | undefined;
};

export type RailPageEntry = {
  readonly id: string;
  readonly title: Words;
  readonly summary: Words;
  readonly section?: Words | undefined;
  readonly icon?: string | undefined;
  readonly count?: number | undefined;
  readonly teamOnly?: boolean | undefined;
  readonly off?: RailOff | undefined;
  readonly loading?: boolean | undefined;
  readonly items?: readonly RailItem[] | undefined;
  readonly draw?: (() => Child) | undefined;
};

export type RailMatcher = (candidate: SearchCandidate, query: string) => MatchResult;

const SCOPE_WORDS: Readonly<Record<RailScope, Words>> = {
  team: ["团队", "Team"],
  person: ["个人", "Person"],
  device: ["本机", "Device"],
};

function renderMarked(text: string, ranges: readonly HighlightRange[]) {
  return splitHighlight(text, ranges).map((part, index) =>
    part.mark ? createElement("mark", { key: index, class: "orbit orbit-rail-page-mark" }, part.text) : part.text);
}

export const RailPage = component({
  id: "rail-page",
  name: ["导航页", "Rail page"],
  purpose: ["设置与结构化工作区页面：宽屏左侧固定导航，窄屏切换为目录与二级页并可返回，支持全局搜索、高亮与高级折叠。", "Settings and structured workspace shell: persistent left rail when wide, index-to-subpage with Back when narrow, live search with highlights, and orderly Advanced disclosures."],
  props: {
    label: s.words(),
    pages: s.own<readonly RailPageEntry[]>(),
    place: s.optional(s.text()),
    active: s.optional(s.bound(s.text())),
    query: s.optional(s.bound(s.text())),
    workspace: s.preset(s.choice("personal", "team"), "team"),
    searchPlaceholder: s.preset(s.words(), ["搜索设置、功能或问题…", "Search settings, features, or symptoms…"]),
    filters: s.preset(s.flag(), true),
    matcher: s.optional(s.own<RailMatcher>()),
    onSelect: s.optional(s.act<[pageId: string]>()),
  },
  words: {
    back: ["返回列表", "Back"],
    nav: ["页面导航", "Page navigation"],
    searchLabel: ["搜索", "Search"],
    clearSearch: ["清除搜索", "Clear search"],
    off: ["已停用", "Off"],
    enable: ["启用模块", "Enable module"],
    modified: ["已修改", "Modified"],
    locked: ["已锁定", "Locked"],
    advanced: ["高级", "Advanced"],
    customized: ["已修改 {count} 项", "{count} customized"],
    reset: ["恢复默认", "Reset"],
    jump: ["前往此页", "Open page"],
    noMatch: ["没有找到符合条件的项目。", "Nothing matches your search or filters."],
    clearFilters: ["清除搜索和筛选", "Clear search and filters"],
    results: ["共找到 {count} 项", "{count} matches"],
    symptomNote: ["可能相关的设置：", "Likely related setting:"],
  },
  role: "region",
  keys: [
    { press: "Mod+F", does: ["聚焦搜索框", "Focuses search"] },
    { press: "ArrowDown", does: ["导航栏移到下一页", "Moves to next page in rail"] },
    { press: "ArrowUp", does: ["导航栏移到上一页", "Moves to previous page in rail"] },
    { press: "Escape", does: ["窄屏返回目录，或清除搜索", "Returns to index when narrow, or clears search"] },
  ],
  states: {
    desktop: ["宽屏双栏：左侧导航与右侧正文", "Wide two-column layout with sticky rail"],
    narrow: ["窄屏目录与二级页返回", "Narrow index and sub-page with Back"],
    search: ["搜索并高亮匹配项与问题症状", "Search highlighting matches and symptoms"],
    off: ["模块已停用时的说明与启用入口", "Module switched off with safe enable exit"],
    advanced: ["高级区折叠与展开", "Orderly Advanced disclosure"],
    loading: ["加载中不发生布局跳动", "Loading without layout jump"],
  },
}, ui => {
  const root = createRef<HTMLElement>();
  const heading = createRef<HTMLHeadingElement>();
  const searchInput = createRef<HTMLInputElement>();
  const navRef = createRef<HTMLElement>();
  const paneRef = createRef<HTMLElement>();

  const visiblePages = () => {
    const { pages, workspace } = ui.props.peek();
    return workspace === "personal" ? pages.filter(p => !p.teamOnly) : pages;
  };

  const memoryKey = () => {
    const place = ui.props.peek().place;
    return place ? `railPage:${place}` : null;
  };

  const initialPageId = () => {
    const { active } = ui.props.peek();
    const list = visiblePages();
    if (active && list.some(p => p.id === active.peek())) return active.peek();
    const key = memoryKey();
    const kept = key ? ui.host.keep.read(key) : null;
    if (typeof kept === "string" && list.some(p => p.id === kept)) return kept;
    return list[0]?.id ?? "";
  };

  const currentId = state(initialPageId());
  const narrow = state(false);
  const narrowView = state<"index" | "page">("index");
  const ownQuery = state("");
  const readQuery = () => ui.props.peek().query?.peek() ?? ownQuery.peek();
  const writeQuery = (next: string) => {
    const bound = ui.props.peek().query;
    if (bound) bound.value = next;
    else ownQuery.value = next;
  };
  const filterModified = state(false);
  const filterLocked = state(false);
  const filterAdvanced = state(false);
  const openAdvanced = state<Readonly<Record<string, boolean>>>({});
  const litItemId = state<string | null>(null);
  const focused = state(false);
  let clearLit: (() => void) | null = null;
  let sized = false;
  let wired = false;

  const setActivePage = (pageId: string, options: { openSubpage?: boolean; focusHeading?: boolean; revealAdvanced?: boolean; highlightItem?: string | undefined } = {}) => {
    currentId.value = pageId;
    const { active, onSelect } = ui.props.peek();
    if (active) active.value = pageId;
    const key = memoryKey();
    if (key) ui.host.keep.write(key, pageId);
    if (options.openSubpage) narrowView.value = "page";
    if (options.revealAdvanced) openAdvanced.value = { ...openAdvanced.peek(), [pageId]: true };
    if (options.highlightItem) {
      litItemId.value = options.highlightItem;
      clearLit?.();
      clearLit = ui.life.after(2400, () => { litItemId.value = null; clearLit = null; });
    }
    onSelect?.(pageId);
    if (paneRef.current) paneRef.current.scrollTop = 0;
    if (options.focusHeading) {
      ui.life.frame(() => { heading.current?.focus({ preventScroll: true }); });
    }
  };

  const clearAllFilters = () => {
    writeQuery("");
    filterModified.value = false;
    filterLocked.value = false;
    filterAdvanced.value = false;
  };

  ui.life.effect(() => {
    if (!focused.value) return;
    const el = root.current;
    if (!el || el.closest('.orbit-layer[data-kind="dialog"]')) return;
    return ui.host.keys(ui.ground.win.value, false, event => {
      if (composing(event)) return false;
      if (!root.current?.contains(event.target as Node)) return false;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        searchInput.current?.focus();
        searchInput.current?.select();
        return true;
      }
      return false;
    });
  });

  ui.drawn(() => {
    const el = root.current;
    if (!el) return;
    if (!sized) {
      sized = true;
      const measure = (width: number) => {
        if (width <= 0) return;
        narrow.value = width < NARROW_PX;
      };
      measure(el.getBoundingClientRect().width);
      ui.life.size(el, ({ width }) => measure(width));
    }
    if (!wired) {
      wired = true;
      focused.value = el.contains(el.ownerDocument.activeElement);
      ui.life.on(el, "focusin", () => { focused.value = true; });
      ui.life.on(el, "focusout", event => {
        const next = (event as FocusEvent).relatedTarget as Node | null;
        if (!next || !el.contains(next)) focused.value = false;
      });
      ui.life.on(el, "keydown", event => {
        if (composing(event)) return;
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
          event.preventDefault();
          event.stopPropagation();
          searchInput.current?.focus();
          searchInput.current?.select();
          return;
        }
        if (event.key === "Escape") {
          if (readQuery().trim()) {
            event.preventDefault();
            event.stopPropagation();
            writeQuery("");
            return;
          }
          if (narrow.peek() && narrowView.peek() === "page") {
            event.preventDefault();
            event.stopPropagation();
            narrowView.value = "index";
            ui.life.frame(() => {
              const activeBtn = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]') ?? navRef.current?.querySelector<HTMLElement>("button");
              activeBtn?.focus({ preventScroll: true });
            });
          }
        }
      });
    } else if (focused.peek() && !el.contains(el.ownerDocument.activeElement)) {
      focused.value = false;
    }
  });

  const onNavKeyDown = (event: KeyboardEvent) => {
    if (composing(event) || !navRef.current) return;
    const buttons = [...navRef.current.querySelectorAll<HTMLElement>(".orbit-rail-page-nav-item")];
    const at = buttons.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons[(next + buttons.length) % buttons.length]?.focus();
  };

  return ({ label, pages, active, query: boundQuery, workspace, searchPlaceholder, filters, matcher }) => {
    const lang = ui.host.language.value;
    const list = workspace === "personal" ? pages.filter(p => !p.teamOnly) : pages;
    const activeId = active?.value ?? currentId.value;
    const selected = list.find(p => p.id === activeId) ?? list[0];
    const q = boundQuery ? boundQuery.value : ownQuery.value;
    const anyFilter = Boolean(q.trim()) || filterModified.value || filterLocked.value || filterAdvanced.value;
    const isNarrow = narrow.value;

    const allItems = list.flatMap(p => (p.items ?? []).map(item => ({ page: p, item })));
    const modifiedCount = allItems.filter(({ item }) => item.modified).length;
    const lockedCount = workspace === "team" ? allItems.filter(({ item }) => Boolean(item.locked)).length : 0;
    const advancedCount = allItems.filter(({ item }) => item.advanced).length;

    const runMatch = (page: RailPageEntry, item: RailItem): MatchResult => {
      const candidate: SearchCandidate = {
        id: item.id,
        pageId: page.id,
        label: item.label,
        summary: item.summary,
        keywords: item.keywords,
        symptoms: item.symptoms,
      };
      return matcher ? matcher(candidate, q) : matchCandidate(candidate, q, lang);
    };

    const groupedResults = anyFilter
      ? list.map(page => {
        const hits = (page.items ?? []).flatMap(item => {
          if (filterModified.value && !item.modified) return [];
          if (filterLocked.value && !item.locked) return [];
          if (filterAdvanced.value && !item.advanced) return [];
          const res = q.trim() ? runMatch(page, item) : { matched: true, field: "label" as const, ranges: [] };
          return res.matched ? [{ item, res }] : [];
        });
        return { page, hits };
      }).filter(group => group.hits.length > 0)
      : [];

    const totalHits = groupedResults.reduce((sum, group) => sum + group.hits.length, 0);

    const drawItemRow = (item: RailItem, match?: MatchResult) => {
      const highlighted = litItemId.value === item.id;
      const titleText = inLanguage(item.label, lang);
      const summaryText = item.summary ? inLanguage(item.summary, lang) : "";
      const scopeChip = item.scope && !(workspace === "personal" && item.scope === "team")
        ? createElement(Chip, { label: SCOPE_WORDS[item.scope] })
        : null;
      return createElement("div", {
        ...ui.at("row", { highlighted, modified: Boolean(item.modified), locked: Boolean(item.locked) }),
        key: item.id,
      },
      createElement("div", ui.at("row-meta"),
        createElement("div", ui.at("row-head"),
          createElement("span", ui.at("row-label"), match?.field === "label" ? renderMarked(titleText, match.ranges) : titleText),
          scopeChip,
          item.modified && item.onReset && createElement(UnfoldingAction, {
            icon: "undo-2",
            label: ["恢复默认", "Reset"],
            words: "unfold",
            onPress: item.onReset,
          })),
        summaryText && createElement("p", ui.at("row-summary"), match?.field === "summary" ? renderMarked(summaryText, match.ranges) : summaryText),
        match?.field === "symptom" && match.symptomText && createElement("p", ui.at("symptom"),
          ui.say("symptomNote"), " ", inLanguage(match.symptomText, lang)),
        item.locked && createElement("p", ui.at("lock-note"),
          createElement(Icon, { name: "lock" }),
          createElement("span", { class: "orbit" }, inLanguage(item.locked, lang)))),
      createElement("div", ui.at("row-control"), item.draw({ highlighted })));
    };

    const drawNavSections = () => {
      const sections: { section: Words | undefined; entries: RailPageEntry[] }[] = [];
      for (const page of list) {
        const prev = sections.at(-1);
        const same = prev && (prev.section?.[0] === page.section?.[0]);
        if (same) prev.entries.push(page);
        else sections.push({ section: page.section, entries: [page] });
      }
      return sections.map((group, sIndex) => createElement("div", { ...ui.at("section"), key: sIndex },
        group.section && createElement("div", ui.at("section-head"), inLanguage(group.section, lang)),
        group.entries.map(page => {
          const isCurrent = selected?.id === page.id;
          return createElement("button", {
            ...ui.at("nav-item", { current: isCurrent, off: Boolean(page.off) }),
            key: page.id,
            type: "button",
            "aria-current": isCurrent ? "page" : undefined,
            onClick: () => setActivePage(page.id, { openSubpage: isNarrow, focusHeading: true }),
          },
          page.icon && createElement(Icon, { name: page.icon }),
          createElement("span", ui.at("nav-text"),
            createElement("span", ui.at("nav-title"), inLanguage(page.title, lang)),
            isNarrow && createElement("span", ui.at("nav-summary"), inLanguage(page.summary, lang))),
          page.off && createElement(Chip, { label: ["已停用", "Off"] }),
          !page.off && page.count !== undefined && createElement(Chip, { label: asWritten(""), count: page.count, words: "hidden" }),
          isNarrow && createElement("span", ui.at("nav-arrow"), createElement(Icon, { name: "chevron-right" })));
        })));
    };

    const drawPageBody = (page: RailPageEntry) => {
      if (page.off) {
        return createElement(EmptyState, {
          kind: page.off.locked ? "locked" : "off",
          reason: page.off.reason,
          detail: page.off.detail,
          primary: page.off.onEnable
            ? { label: page.off.enableLabel ?? ["启用模块", "Enable module"], onPress: page.off.onEnable, blocked: page.off.locked }
            : undefined,
        });
      }
      if (page.draw) {
        return page.loading
          ? createElement(LoadingState, { kind: "line", delay: 300, deadline: 0 }, page.draw())
          : page.draw();
      }
      const items = page.items ?? [];
      if (page.loading && items.length === 0) {
        return createElement(LoadingState, { kind: "skeleton", shape: "rows", count: 4, delay: 300, deadline: 0 });
      }
      const mainItems = items.filter(item => !item.advanced);
      const advItems = items.filter(item => item.advanced);
      const advModified = advItems.filter(item => item.modified).length;
      const advOpen = Boolean(openAdvanced.value[page.id]);
      const content = [
        createElement("div", ui.at("rows"), mainItems.map(item => drawItemRow(item))),
        advItems.length > 0 && createElement("div", ui.at("advanced", { open: advOpen }),
          createElement("button", {
            ...ui.at("advanced-head"),
            type: "button",
            "aria-expanded": advOpen,
            "aria-controls": ui.id(`adv-${page.id}`),
            onClick: () => { openAdvanced.value = { ...openAdvanced.peek(), [page.id]: !advOpen }; },
          },
          createElement("span", ui.at("advanced-chevron"), createElement(Icon, { name: "chevron-right" })),
          createElement("span", ui.at("advanced-title"), ui.say("advanced")),
          advModified > 0 && createElement(Chip, { label: fill(["已修改 {count} 项", "{count} customized"], { count: advModified }) })),
          advOpen && createElement("div", { ...ui.at("advanced-body"), id: ui.id(`adv-${page.id}`) },
            advItems.map(item => drawItemRow(item)))),
      ];
      return page.loading
        ? createElement(LoadingState, { kind: "line", delay: 300, deadline: 0 }, content)
        : content;
    };

    const showIndexOnly = isNarrow && !anyFilter && narrowView.value === "index";
    const showSubpage = !isNarrow || narrowView.value === "page";

    return createElement("div", {
      ...ui.at(undefined, { narrow: isNarrow, searching: anyFilter }),
      ref: root,
      role: "region",
      "aria-labelledby": ui.id("label"),
    },
    createElement("span", { class: "orbit", id: ui.id("label"), "data-unseen": "" }, ui.say(label)),
    createElement("header", ui.at("top"),
      createElement("div", ui.at("search"),
        createElement(Icon, { name: "search" }),
        createElement("label", { class: "orbit", htmlFor: ui.id("search"), "data-unseen": "" }, ui.say("searchLabel")),
        createElement("input", {
          ...ui.at("search-input"),
          id: ui.id("search"),
          ref: searchInput,
          type: "search",
          value: q,
          placeholder: ui.say(searchPlaceholder),
          onCompositionEnd: (event: CompositionEvent) => { writeQuery((event.target as HTMLInputElement).value); },
          onInput: (event: Event) => { writeQuery((event.target as HTMLInputElement).value); },
        }),
        q && createElement(UnfoldingAction, {
          icon: "x",
          label: ["清除搜索", "Clear search"],
          words: "unfold",
          toward: "start",
          onPress: () => { writeQuery(""); searchInput.current?.focus(); },
        })),
      filters && createElement("div", ui.at("filters"),
        createElement(FilterChip, { label: ["已修改", "Modified"], count: modifiedCount, on: filterModified }),
        workspace === "team" && createElement(FilterChip, { label: ["已锁定", "Locked"], count: lockedCount, on: filterLocked, tone: "warn" }),
        createElement(FilterChip, { label: ["高级", "Advanced"], count: advancedCount, on: filterAdvanced }))),
    anyFilter
      ? createElement("div", ui.at("results"),
        createElement("p", { ...ui.at("results-count"), role: "status", "aria-live": "polite" },
          ui.say(fill(["共找到 {count} 项", "{count} matches"], { count: totalHits }))),
        groupedResults.length === 0
          ? createElement(EmptyState, {
            kind: "filtered",
            announce: true,
            reason: ["没有找到符合条件的项目。", "Nothing matches your search or filters."],
            primary: { label: ["清除搜索和筛选", "Clear search and filters"], onPress: clearAllFilters },
          })
          : groupedResults.map(({ page, hits }) => createElement("section", { ...ui.at("result-group"), key: page.id },
            createElement("div", ui.at("result-head"),
              createElement("h3", ui.at("result-title"), inLanguage(page.title, lang)),
              createElement(UnfoldingAction, {
                icon: "chevron-right",
                label: ["前往此页", "Open page"],
                words: "shown",
                onPress: () => {
                  const firstAdv = hits.some(h => h.item.advanced);
                  clearAllFilters();
                  setActivePage(page.id, { openSubpage: isNarrow, focusHeading: true, revealAdvanced: firstAdv, highlightItem: hits[0]?.item.id });
                },
              })),
            hits.map(({ item, res }) => drawItemRow(item, res)))))
      : createElement("div", ui.at("body", { narrow: isNarrow }),
        (!isNarrow || showIndexOnly) && createElement("nav", {
          ...ui.at("nav"),
          ref: navRef,
          "aria-labelledby": ui.id("nav-label"),
          onKeyDown: onNavKeyDown,
        },
        createElement("span", { class: "orbit", id: ui.id("nav-label"), "data-unseen": "" }, ui.say("nav")),
        drawNavSections()),
        showSubpage && selected && createElement("div", {
          ...ui.at("pane"),
          ref: paneRef,
          role: "region",
          "aria-labelledby": ui.id("page-title"),
        },
        isNarrow && createElement("div", ui.at("back-bar"),
          createElement("button", {
            ...ui.at("back"),
            type: "button",
            onClick: () => {
              narrowView.value = "index";
              ui.life.frame(() => {
                const activeBtn = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]') ?? navRef.current?.querySelector<HTMLElement>("button");
                activeBtn?.focus({ preventScroll: true });
              });
            },
          },
          createElement("span", ui.at("back-icon"), createElement(Icon, { name: "chevron-right" })),
          createElement("span", { class: "orbit" }, ui.say("back")))),
        createElement("h2", { ...ui.at("page-title"), id: ui.id("page-title"), ref: heading, tabIndex: -1 }, inLanguage(selected.title, lang)),
        createElement("p", ui.at("page-summary"), inLanguage(selected.summary, lang)),
        drawPageBody(selected))));
  };
});
