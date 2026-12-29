import { switchModule, updateSettings, type Draw, type Item, type ModuleState, type Screen, type Stay } from "../../../kernel/index.ts";
import { guideTop, type GuideOpenInput, type GuideTopData } from "../../../contracts/system-reader.ts";
import {
  adaptGuideMarkdown,
  createGuideSearcher,
  guideAccess,
  headingAnchor,
  parseGuideLink,
  type GuideBody,
  type GuideLanguage,
  type GuideMeta,
  type GuidePageMeta,
  type GuideSearchHit,
  type GuideTarget,
  type GuideWhenEnv,
} from "../../../shared/guide/index.ts";
import {
  AlertBar,
  asWritten,
  component,
  Contribution,
  derived,
  EmptyState,
  fill,
  find,
  h,
  list,
  loadGuideBody,
  loadGuideMeta,
  LoadingState,
  mount,
  Native,
  Page,
  s,
  state,
  type Child,
  type From,
  type Life,
  type Screens,
  type Words,
} from "../../../ui/index.ts";
import { inlineGuideDrawings } from "./drawings.ts";

export interface GuideHistoryEntry {
  readonly page: string | null;
  readonly section: string | null;
  readonly scroll?: number | undefined;
}

export interface GuideTabState {
  readonly entries: readonly GuideHistoryEntry[];
  readonly index: number;
}

export interface GuideController {
  navigate(target: GuideTarget): void;
}

interface HomeRow {
  readonly id: string;
  readonly group: string;
  readonly page: GuidePageMeta;
  readonly featured: boolean;
}

const words = {
  guide: ["指南", "Guide"],
  back: ["返回", "Back"],
  search: ["搜索指南", "Search the guide"],
  clear: ["清除搜索", "Clear search"],
  startHere: ["从这里开始", "Start here"],
  noHits: ["没有找到相关页面。", "No matching guide pages."],
  empty: ["还没有可阅读的指南页面。", "No guide pages are available yet."],
  topFailed: ["指南顶部内容未能显示，下面是全部指南页面。", "The guide introduction could not be shown; all guide pages are below."],
  off: ["“{name}”已停用。", "{name} is switched off."],
  switchOn: ["启用", "Switch on"],
  switchFirst: ["先启用“{name}”", "Switch on {name} first"],
  loadFailed: ["指南内容未能打开。", "The guide could not be loaded."],
} satisfies Record<string, Words>;

export function envFromStay(stay: Pick<Stay, "workspace" | "may">): GuideWhenEnv {
  const team = stay.workspace.kind === "team";
  return {
    workspace: stay.workspace.kind,
    role: team && stay.may(updateSettings, { set: {}, for: "team" }).yes ? "maintainer" : undefined,
  };
}

function parseTabState(look: unknown, initial?: GuideOpenInput): GuideTabState {
  if (look && typeof look === "object" && !Array.isArray(look)) {
    const raw = look as { entries?: unknown; index?: unknown };
    if (Array.isArray(raw.entries) && raw.entries.length > 0 && typeof raw.index === "number") {
      const entries: GuideHistoryEntry[] = raw.entries
        .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === "object")
        .map(e => ({
          page: typeof e.page === "string" ? e.page : null,
          section: typeof e.section === "string" ? e.section : null,
          ...(typeof e.scroll === "number" ? { scroll: e.scroll } : {}),
        }));
      if (entries.length > 0) {
        const index = Math.max(0, Math.min(entries.length - 1, Math.floor(raw.index)));
        const reqPage = initial?.page?.trim() || null;
        const reqSection = reqPage && initial?.section?.trim() ? initial.section.trim() : null;
        const cur = entries[index];
        if (reqPage && (!cur || cur.page !== reqPage || cur.section !== reqSection)) {
          const next = [...entries.slice(0, index + 1), { page: reqPage, section: reqSection }];
          return { entries: next, index: next.length - 1 };
        }
        return { entries, index };
      }
    }
  }
  const page = initial?.page?.trim() || null;
  const section = page && initial?.section?.trim() ? initial.section.trim() : null;
  return { entries: [{ page, section }], index: 0 };
}

function serializeTabState(tab: GuideTabState) {
  return {
    index: tab.index,
    entries: tab.entries.map(e => ({
      page: e.page,
      section: e.section,
      ...(e.scroll !== undefined ? { scroll: Math.round(e.scroll) } : {}),
    })),
  };
}

function firstOffModule(all: readonly ModuleState[], targetIds: readonly string[]): { readonly off: ModuleState; readonly start: ModuleState } | null {
  const byId = new Map(all.map(m => [m.of.id, m]));
  const off = targetIds.map(id => byId.get(id)).find(m => m && !m.of.fixed && m.state === "off");
  if (!off) return null;
  const seen = new Set<string>();
  const findFirst = (one: ModuleState): ModuleState => {
    if (seen.has(one.of.id)) return one;
    seen.add(one.of.id);
    const deps = [...(one.of.needs ?? []), ...(one.of.when?.module ? [one.of.when.module] : [])];
    const depOff = deps.map(d => byId.get(d.id)).find(m => m && m.state === "off");
    return depOff ? findFirst(depOff) : one;
  };
  return { off, start: findFirst(off) };
}

function scrollToSection(container: HTMLElement, section: { readonly en: string; readonly zh: string }, language: GuideLanguage): void {
  const wanted = headingAnchor(language === "zh" ? section.zh : section.en);
  const alt = headingAnchor(language === "zh" ? section.en : section.zh);
  const headings = [...container.querySelectorAll<HTMLElement>("h2, h3")];
  const match = headings.find(el => {
    const slug = headingAnchor(el.textContent ?? "");
    return slug === wanted || slug === alt;
  });
  match?.scrollIntoView({ block: "start" });
}

const GuidePageBody = component({
  id: "guide-body",
  name: ["指南正文", "Guide content"],
  purpose: ["使用 Obsidian 自身的渲染器绘制单篇指南，处理内部链接和语言主题适配的示意图。", "Renders one guide page with Obsidian's renderer, wiring internal links and language/theme drawings."],
  props: {
    pageId: s.text(),
    markdown: s.text(),
    language: s.choice("zh", "en"),
    sectionEn: s.optional(s.text()),
    sectionZh: s.optional(s.text()),
    restoreScroll: s.optional(s.number()),
    body: s.own<GuideBody>(),
    onLink: s.own<(page: string, anchor?: string) => void>(),
  },
  words: {},
  role: "article",
  keys: [],
  states: { rest: ["已渲染", "Rendered"] },
}, ui => {
  return ({ pageId, markdown, language, sectionEn, sectionZh, restoreScroll, body, onLink }) =>
    h(Native, {
      key: `${pageId}:${language}:${sectionEn ?? ""}:${markdown.length}`,
      mount: (el: HTMLElement, life: Life) => {
        el.className = "orbit-guide-column orbit-guide-markdown markdown-rendered";
        const platform = ui.host.platform ?? "mac";
        const hotkeys = ui.host.hotkeys?.();
        const adapted = adaptGuideMarkdown(markdown, { language, platform, hotkeys });
        let cancelled = false;
        life.own(() => { cancelled = true; });

        life.on(el, "click", event => {
          const target = event.target as Element | null;
          const anchor = target?.closest?.("a");
          if (!anchor) return;
          const href = anchor.getAttribute("data-href") ?? anchor.getAttribute("href") ?? "";
          const parsed = parseGuideLink(href, pageId);
          if (!parsed) return;
          event.preventDefault();
          event.stopPropagation();
          onLink(parsed.page, parsed.anchor);
        });

        const renderFn = ui.host.renderMarkdown;
        if (!renderFn) return;
        void renderFn(adapted, el, life).then(() => {
          if (cancelled || life.ended) return;
          inlineGuideDrawings(el, body, language);
          if (restoreScroll === undefined && sectionEn && sectionZh) {
            scrollToSection(el, { en: sectionEn, zh: sectionZh }, language);
          } else {
            const scroller = el.closest(".orbit-page-body");
            if (scroller) scroller.scrollTop = restoreScroll ?? 0;
          }
        }, error => {
          if (!cancelled && !life.ended) ui.host.report(error, ui.ground);
        });
      },
    });
});

interface ViewProps {
  readonly screen: Screen;
  readonly stay: Stay;
  readonly ui?: Pick<Screens, "again" | "pressed" | "stay"> | undefined;
  readonly initial?: GuideOpenInput | undefined;
  readonly register?: ((controller: GuideController | null) => void) | undefined;
}

const GuideSurface = component({
  id: "guide-surface",
  name: ["指南视图", "Guide view"],
  purpose: ["单栏无框的离线指南：顶部一行含返回、标题与搜索，下方为首页问题或单篇正文。", "Single-column frameless offline guide: one top line with back, title and search, above home questions or one page."],
  props: {
    view: s.own<ViewProps>(),
  },
  words,
  role: "region",
  keys: [
    { press: "Alt+ArrowLeft", does: ["返回上一页", "Go back"] },
    { press: "/", does: ["搜索指南", "Search the guide"] },
  ],
  states: { home: ["首页", "Home"], page: ["正文", "Page"], search: ["搜索", "Search"] },
}, ui => {
  const { screen, stay, ui: program, initial, register } = ui.props.peek().view;
  const loaded = state<{ readonly meta: GuideMeta; readonly body: GuideBody } | null>(null);
  const failed = state<boolean>(false);
  const kept = (screen.look ?? {}) as { readonly search?: unknown };
  const query = state(typeof kept.search === "string" ? kept.search : "");
  const tab = state<GuideTabState>(parseTabState(screen.look, initial));
  ui.life.effect(() => { screen.keep?.({ ...serializeTabState(tab.value), search: query.value }); });
  const modules = state<readonly ModuleState[]>([]);
  const tops = state<readonly Item<GuideTopData, Draw>[]>([]);
  const rightsTurn = state(0);

  const currentScroll = (): number => screen.el.querySelector(".orbit-page-body")?.scrollTop ?? 0;

  const commitTab = (next: GuideTabState) => {
    tab.value = next;
    screen.keep?.({ ...serializeTabState(next), search: query.peek() });
  };

  const navigateTo = (target: GuideTarget) => {
    const data = loaded.peek();
    const env = envFromStay(stay);
    const lang = ui.host.language.peek();
    let page: string | null = target.page?.trim() || null;
    let section: string | null = target.section?.trim() || null;
    if (data && page) {
      const resolved = guideAccess(data.meta, env).resolveTarget({ page, section: section ?? undefined }, lang);
      if (resolved.kind === "home") {
        page = null;
        section = null;
      } else if (resolved.kind === "redirect") {
        page = resolved.page.id;
        section = null;
      } else {
        page = resolved.page.id;
        section = resolved.section?.id ?? null;
      }
    }
    const prev = tab.peek();
    const cur = prev.entries[prev.index];
    if (cur && cur.page === page && cur.section === section) {
      query.value = "";
      return;
    }
    const entries = prev.entries.slice(0, prev.index + 1);
    if (entries.length > 0) {
      const last = entries[entries.length - 1]!;
      entries[entries.length - 1] = { ...last, scroll: currentScroll() };
    }
    entries.push({ page, section });
    const trimmed = entries.length > 50 ? entries.slice(entries.length - 50) : entries;
    query.value = "";
    commitTab({ entries: trimmed, index: trimmed.length - 1 });
  };

  const goBack = () => {
    const prev = tab.peek();
    if (prev.index > 0) {
      commitTab({ entries: prev.entries, index: prev.index - 1 });
      return;
    }
    const cur = prev.entries[prev.index];
    if (cur?.page) {
      commitTab({ entries: [{ page: null, section: null }], index: 0 });
    }
  };

  register?.({ navigate: navigateTo });
  ui.life.own(() => register?.(null));

  ui.life.own(stay.modules((all: readonly ModuleState[]) => { modules.value = all; }));
  ui.life.own(stay.rights(() => { rightsTurn.value += 1; }));
  ui.life.own(stay.items(guideTop, (items: readonly Item<GuideTopData, Draw>[]) => { tops.value = items; }));

  ui.life.on(screen.el, "keydown", event => {
    const target = event.target as Element | null;
    const typing = Boolean(target?.closest?.("input, textarea, [contenteditable='true']"));
    if ((event.altKey && event.key === "ArrowLeft") || ((event.metaKey || event.ctrlKey) && event.key === "[")) {
      event.preventDefault();
      goBack();
      return;
    }
    if (!typing && event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      find(screen.el);
    }
  });

  void Promise.all([loadGuideMeta(), loadGuideBody()]).then(
    ([meta, body]) => {
      if (ui.life.ended) return;
      loaded.value = { meta, body };
    },
    error => {
      if (ui.life.ended) return;
      failed.value = true;
      ui.host.report(error, ui.ground);
    },
  );

  const envSignal = derived(() => {
    rightsTurn.value;
    return envFromStay(stay);
  });

  const searcher = derived(() => {
    const data = loaded.value;
    if (!data) return null;
    return createGuideSearcher(data.meta, data.body, envSignal.value);
  });

  return () => {
    const lang: GuideLanguage = ui.host.language.value;
    const data = loaded.value;
    const currentTab = tab.value;
    const entry = currentTab.entries[currentTab.index] ?? { page: null, section: null };
    const env = envSignal.value;
    const typed = query.value.trim();

    if (failed.value) {
      screen.title(ui.say("guide"));
      return h(Page, { title: words.guide },
        h(EmptyState, { reason: words.loadFailed, kind: "empty" }),
      );
    }

    if (!data) {
      screen.title(ui.say("guide"));
      return h(Page, { title: words.guide },
        h(LoadingState, { deadline: 0, kind: "skeleton" }),
      );
    }

    const access = guideAccess(data.meta, env);
    const resolved = entry.page ? access.resolveTarget({ page: entry.page, section: entry.section ?? undefined }, lang) : { kind: "home" as const };
    const activePage = resolved.kind === "home" ? null : resolved.page;
    const activeSection = resolved.kind === "page" ? resolved.section : undefined;
    const canGoBack = currentTab.index > 0 || Boolean(activePage);
    const titleWords: Words = activePage ? [activePage.zh, activePage.en] : words.guide;
    screen.title(lang === "zh" ? titleWords[0] : titleWords[1]);

    let bodyNode: Child;
    if (typed) {
      const hits: readonly GuideSearchHit[] = searcher.value ? searcher.value(typed, lang) : [];
      bodyNode = list({
        label: words.search,
        place: "system.guide.search",
        rows: hits,
        id: hit => `${hit.page.id}:${hit.section?.id ?? ""}`,
        name: hit => hit.section
          ? `${lang === "zh" ? hit.page.zh : hit.page.en} · ${lang === "zh" ? hit.section.zh : hit.section.en}`
          : (lang === "zh" ? hit.page.zh : hit.page.en),
        more: hit => asWritten(hit.snippet),
        facts: [],
        empty: h(EmptyState, {
          reason: words.noHits,
          kind: "filtered",
          primary: { label: words.clear, onPress: () => { query.value = ""; } },
        }),
        onOpen: hit => navigateTo({ page: hit.page.id, ...(hit.section ? { section: hit.section.id } : {}) }),
      });
    } else if (activePage) {
      const readable = access.readPage(data.body, activePage.id, lang, activeSection?.id);
      const offInfo = readable ? firstOffModule(modules.value, readable.modules) : null;
      const canEnable = offInfo ? stay.may(switchModule, { module: offInfo.start.of.id, on: true, for: "device" }).yes : false;
      const offName: Words = offInfo ? [offInfo.off.of.name?.zh ?? offInfo.off.of.id, offInfo.off.of.name?.en ?? offInfo.off.of.id] : ["", ""];
      const startName: Words = offInfo ? [offInfo.start.of.name?.zh ?? offInfo.start.of.id, offInfo.start.of.name?.en ?? offInfo.start.of.id] : ["", ""];
      const offActLabel = offInfo && offInfo.start.of.id !== offInfo.off.of.id ? fill(words.switchFirst, { name: startName }) : words.switchOn;

      bodyNode = [
        offInfo && h(AlertBar, {
          key: "off",
          tone: "warn",
          text: fill(words.off, { name: offName }),
          ...(canEnable ? {
            exits: [{
              label: offActLabel,
              onPress: (from: From) => stay.call(
                switchModule,
                { module: offInfo.start.of.id, on: true, for: "device" },
                { press: screen.pressed(from.event) },
              ),
            }],
          } : {}),
        }),
        readable
          ? h(GuidePageBody, {
              key: "body",
              pageId: readable.page.id,
              markdown: readable.markdown,
              language: lang,
              ...(readable.section ? { sectionEn: readable.section.en, sectionZh: readable.section.zh } : {}),
              ...(entry.scroll !== undefined ? { restoreScroll: entry.scroll } : {}),
              body: data.body,
              onLink: (page, anchor) => navigateTo({ page, ...(anchor ? { section: anchor } : {}) }),
            })
          : h(EmptyState, { key: "empty", reason: words.empty, kind: "empty" }),
      ];
    } else {
      const topList = access.topPages();
      const groupList = access.otherGroups();
      const topContributions = tops.value;
      const homeGroups = [
        ...(topList.length ? [{ id: "top", name: words.startHere }] : []),
        ...groupList.map(({ group }) => ({ id: group.id, name: [group.zh, group.en] as Words })),
      ];
      const homeRows: HomeRow[] = [
        ...topList.map(page => ({ id: `top:${page.id}`, group: "top", page, featured: true })),
        ...groupList.flatMap(({ group, pages }) => pages.map(page => ({ id: page.id, group: group.id, page, featured: false }))),
      ];
      bodyNode = [
        ...(topContributions.length > 0 && program
          ? topContributions.map(item => h(Contribution, {
              key: `top:${item.id}`,
              of: item,
              ui: program,
              input: { open: navigateTo },
              cause: words.topFailed,
              density: "inline",
            }))
          : []),
        list({
          label: words.guide,
          place: "system.guide.home",
          rows: homeRows,
          id: row => row.id,
          group: row => row.group,
          groups: homeGroups,
          name: row => row.featured
            ? (lang === "zh" ? row.page.zh : row.page.en)
            : (lang === "zh" ? row.page.question.zh : row.page.question.en),
          more: row => asWritten(row.featured
            ? (lang === "zh" ? row.page.question.zh : row.page.question.en)
            : (lang === "zh" ? row.page.zh : row.page.en)),
          facts: [],
          empty: h(EmptyState, { reason: words.empty, kind: "empty" }),
          onOpen: row => navigateTo({ page: row.page.id }),
        }),
      ];
    }

    return h(Page, {
      title: titleWords,
      ...(canGoBack ? { back: { label: words.back, onPress: goBack } } : {}),
      find: { label: words.search, value: query },
    }, bodyNode);
  };
});

export function drawGuideView(
  screen: Screen,
  stay: Stay,
  options: {
    readonly ui?: Pick<Screens, "again" | "pressed" | "stay"> | undefined;
    readonly initial?: GuideOpenInput | undefined;
    readonly register?: ((controller: GuideController | null) => void) | undefined;
  } = {},
) {
  return mount(screen, stay, () => h(GuideSurface, {
    view: {
      screen,
      stay,
      ui: options.ui,
      initial: options.initial ?? (screen.input as GuideOpenInput | undefined),
      register: options.register,
    },
  }));
}
