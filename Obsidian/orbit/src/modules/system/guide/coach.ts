import { moduleSeenKey, type GuideSurface, type ModuleTourDef, type ModuleTourStep } from "../../../contracts/system-guide.ts";
import type { Name } from "../../../kernel/index.ts";
import { ActionRow, Button, fill, h, Life, mount, state, type Ground, type Mounted, type State, type Words } from "../../../ui/index.ts";
import { moduleTours } from "./module-tours.ts";

const NARROW_PX = 640, MARGIN_PX = 8, GAP_PX = 12, ARROW_PX = 10;
const HELD_SELECTOR = ".orbit-layer:not([data-leaving]) .orbit-setting-sheet, .orbit-dialog:not([data-leaving]) .orbit-setting-sheet, [role='dialog']:not([data-leaving]), .modal-container, .orbit-layer:not([data-leaving]), .menu, .suggestion-container, .prompt";
const SHEET_SELECTOR = ".orbit-layer:not([data-leaving]) .orbit-setting-sheet, .orbit-dialog:not([data-leaving]) .orbit-setting-sheet";
export interface CoachDeps {
  readonly ground: Ground;
  readonly workspace: () => "solo" | "team";
  readonly autoOn: () => boolean;
  readonly seen: () => ReadonlySet<string>;
  readonly markSeen: (module: string) => void;
  readonly turnOff: () => void;
  readonly openGuide: (page: string | undefined) => void;
  readonly suppressed?: () => boolean;
  readonly tours?: readonly ModuleTourDef[];
}
const words = {
  step: ["步骤 {at} / {of}", "Step {at} of {of}"],
  button: ["按钮：{name}", "Button: {name}"],
  back: ["上一步", "Back"],
  next: ["下一步", "Next"],
  done: ["完成", "Done"],
  skip: ["跳过", "Skip"],
  off: ["不再自动提示", "Turn off auto-guides"],
  guide: ["查看指南", "Open guide"],
  actions: ["引导操作", "Guide actions"],
} satisfies Record<string, Words>;

type Side = "top" | "bottom" | "left" | "right";
type Place = { readonly kind: GuideSurface["kind"]; readonly id: string };
interface Parts {
  readonly card: HTMLElement;
  readonly badge: HTMLElement;
  readonly counter: HTMLElement;
  readonly dots: HTMLElement;
  readonly title: HTMLElement;
  readonly hint: HTMLElement;
  readonly intro: HTMLElement;
  readonly body: HTMLElement;
  readonly actions: HTMLElement;
  readonly arrow: HTMLElement;
}
interface ActionsView { readonly back: boolean; readonly last: boolean; readonly guide: boolean }
interface Active {
  readonly def: ModuleTourDef;
  readonly surface: Place | null;
  readonly steps: readonly ModuleTourStep[];
  readonly life: Life;
  readonly card: HTMLElement;
  readonly view: State<ActionsView>;
  readonly mounted: Mounted;
  readonly parts: Parts;
  readonly win: Window;
  target: HTMLElement | null;
  stepLife: Life | null;
  at: number;
  side: Side;
}

export class ModuleCoach {
  readonly #deps: CoachDeps;
  readonly #tours: readonly ModuleTourDef[];
  readonly #life: Life;
  #active: Active | null = null;
  #pending: { readonly def: ModuleTourDef; readonly place: Place } | null = null;
  #turn = 0;

  constructor(deps: CoachDeps) {
    this.#deps = deps;
    this.#tours = deps.tours ?? moduleTours;
    this.#life = new Life(deps.ground);
  }

  active(): boolean { return this.#active !== null; }

  surface(change: GuideSurface): void {
    if (!change.open) {
      if (this.#active && this.#closes(this.#active.def, this.#active.surface, change)) this.stop();
      if (this.#pending && this.#closes(this.#pending.def, this.#pending.place, change)) {
        this.#turn += 1;
        this.#pending = null;
      }
      return;
    }
    if (this.#active?.surface?.kind === change.kind && this.#active.surface.id === change.id) return;
    if (this.#pending?.place.kind === change.kind && this.#pending.place.id === change.id) return;
    if (this.#active) this.stop();
    const defs = this.#tours.filter(def => this.#here(def, change));
    if (!defs.length || !this.#deps.autoOn() || this.#suppressed(change.kind)) return;
    const def = defs.find(one => !this.#deps.seen().has(moduleSeenKey(one.module)));
    if (!def) return;
    const place: Place = { kind: change.kind, id: change.id };
    const turn = ++this.#turn;
    this.#pending = { def, place };
    const attempt = (left: number) => {
      if (turn !== this.#turn || this.#active || !this.#deps.autoOn() || this.#suppressed(change.kind)) {
        if (turn === this.#turn) this.#pending = null;
        return;
      }
      if (this.start(def.module, place)) return;
      if (left > 1) this.#life.frame(() => { attempt(left - 1); });
      else if (turn === this.#turn) this.#pending = null;
    };
    this.#life.frame(() => { attempt(12); });
  }

  startSoon(module: string, frames = 24): void {
    const def = this.#tours.find(one => one.module === module);
    if (!def) return;
    const firstPlace = def.places?.[0];
    const place: Place | null = firstPlace ? { kind: firstPlace.kind, id: firstPlace.id }
      : def.viewIds[0] ? { kind: "view", id: def.viewIds[0] } : null;
    const turn = ++this.#turn;
    this.#pending = place ? { def, place } : null;
    const attempt = (left: number) => {
      if (turn !== this.#turn || this.#active) {
        if (turn === this.#turn) this.#pending = null;
        return;
      }
      if (this.start(module, place)) return;
      if (left > 1) this.#life.frame(() => { attempt(left - 1); });
      else if (turn === this.#turn) this.#pending = null;
    };
    attempt(frames);
  }

  start(module: string, surface: Place | null = null): boolean {
    const def = this.#tours.find(one => one.module === module);
    if (!def) return false;
    const solo = this.#deps.workspace() !== "team";
    const steps = def.steps.filter(one => !(one.teamOnly && solo));
    const first = this.#findStep(steps, 0, 1, surface);
    if (first < 0) return false;
    this.stop();
    const win = this.#deps.ground.win.peek();
    const parts = this.#makeParts(win.document, def.module);
    const view = state<ActionsView>({ back: false, last: false, guide: false });
    const mounted = mount(this.#deps.ground.host, parts.actions, () => this.#drawActions(view.value));
    const life = this.#life.child();
    const active: Active = { def, surface, steps, life, card: parts.card, view, mounted, parts, win, target: null, stepLife: null, at: first, side: steps[first]!.side ?? "bottom" };
    const host = surface?.kind === "settings" ? (win.document.querySelector(".modal.mod-settings") ?? win.document.body) : win.document.body;
    host.appendChild(parts.card);
    const cardSizes = life.sizes(() => { this.#place(active); });
    cardSizes.add(parts.card);
    life.on(win, "resize", () => { this.#place(active); });
    life.on(win, "scroll", () => { this.#place(active); }, { capture: true });
    if (win.visualViewport) {
      life.on(win.visualViewport as EventTarget, "resize", () => { this.#place(active); });
      life.on(win.visualViewport as EventTarget, "scroll", () => { this.#place(active); });
    }
    life.on(win, "keydown", event => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229 || this.#held()) return;
      event.preventDefault();
      this.#dismiss(active);
    }, { capture: true });
    life.own(() => {
      this.#detachTarget(active);
      mounted.end();
      parts.card.remove();
    });
    this.#active = active;
    this.#show(active, first);
    return this.#active === active;
  }

  stop(): void {
    this.#turn += 1;
    this.#pending = null;
    const active = this.#active;
    if (!active) return;
    this.#active = null;
    active.life.end();
  }

  destroy(): void {
    this.stop();
    this.#life.end();
  }

  #drawActions(view: ActionsView) {
    return h(ActionRow, { label: words.actions },
      view.back && h(Button, { key: "back", label: words.back, onPress: () => { this.back(); } }),
      h(Button, { key: "next", label: view.last ? words.done : words.next, tone: "main", onPress: () => { if (view.last) this.finish(); else this.next(); } }),
      h(Button, { key: "skip", label: words.skip, onPress: () => { this.skip(); } }),
      view.guide && h(Button, { key: "guide", label: words.guide, icon: "book-open", onPress: () => { this.openGuide(); } }),
      h(Button, { key: "off", label: words.off, onPress: () => { this.turnOff(); } }));
  }

  #language(): "zh" | "en" { return this.#deps.ground.host.language.value; }
  #text(name: Name): string { return this.#language() === "zh" ? name.zh : name.en; }
  #phrase(template: Words, values: Readonly<Record<string, string | number>>): string {
    const [zh, en] = fill(template, values);
    return this.#language() === "zh" ? zh : en;
  }

  #makeParts(doc: Document, module: string): Parts {
    const make = (tag: string, className: string) => { const el = doc.createElement(tag); el.className = className; return el; };
    const card = make("section", "orbit orbit-root orbit-coach-card");
    card.setAttribute("role", "region");
    card.setAttribute("aria-live", "polite");
    card.dataset.side = "bottom";
    card.dataset.docked = "false";
    const inner = make("div", "orbit-coach-inner");
    const head = make("header", "orbit-coach-head"), badge = make("span", "orbit-coach-badge"), counter = make("span", "orbit-coach-step"), dots = make("span", "orbit-coach-dots");
    dots.setAttribute("aria-hidden", "true");
    head.append(badge, counter, dots);
    const title = make("h3", "orbit-coach-title");
    title.id = `orbit-coach-title-${module}`;
    card.setAttribute("aria-labelledby", title.id);
    const hint = make("span", "orbit-coach-hint"), intro = make("p", "orbit-coach-intro"), body = make("p", "orbit-coach-text"), actions = make("div", "orbit-coach-actions"), arrow = make("span", "orbit-coach-arrow");
    arrow.setAttribute("aria-hidden", "true");
    inner.append(head, title, hint, intro, body, actions);
    card.append(inner, arrow);
    return { card, badge, counter, dots, title, hint, intro, body, actions, arrow };
  }

  #findStep(steps: readonly ModuleTourStep[], from: number, step: 1 | -1, surface: Place | null): number {
    for (let at = from; at >= 0 && at < steps.length; at += step) if (this.#targetOf(steps[at]!, surface)) return at;
    return -1;
  }

  #here(def: ModuleTourDef, change: GuideSurface): boolean {
    if (change.kind === "view" && def.viewIds.includes(change.id)) return true;
    return Boolean(def.places?.some(place => place.kind === change.kind && place.id === change.id));
  }

  #closes(def: ModuleTourDef, surface: Place | null, change: GuideSurface): boolean {
    if (!surface) return false;
    if (surface.kind === change.kind && surface.id === change.id) return true;
    return change.kind === "view" && Boolean(def.places?.some(place => place.kind === surface.kind && place.id === surface.id && place.within === change.id));
  }

  #norm(text: string | null | undefined): string { return (text ?? "").replace(/\s+/g, " ").trim(); }

  #hasLabelPart(element: HTMLElement, step: ModuleTourStep): boolean {
    if (!step.labelSelector) return true;
    try { return element.querySelector(step.labelSelector) !== null; } catch { return false; }
  }

  #says(element: HTMLElement, step: ModuleTourStep): boolean {
    if (!step.label) return true;
    const want = this.#norm(this.#text(step.label));
    const has = (node: Element) => this.#norm(node.textContent) === want || this.#norm(node.getAttribute("data-words")) === want;
    if (!step.labelSelector) return has(element);
    let parts: Element[];
    try { parts = [...element.querySelectorAll(step.labelSelector)]; } catch { return false; }
    return parts.some(has);
  }

  #scopeOf(doc: Document, surface: Place | null): { readonly root: ParentNode; readonly strict: boolean } {
    if (surface?.kind === "settings") {
      const host = doc.querySelector<HTMLElement>(".modal.mod-settings");
      if (host && this.#shown(host)) return { root: host, strict: true };
    } else if (surface?.kind === "dialog") {
      const dialogs = [...doc.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='dialog']:not([data-leaving]), .orbit-dialog:not([data-leaving])")].filter(one => this.#shown(one));
      const host = dialogs.at(-1);
      if (host) return { root: host, strict: true };
    } else if (surface?.kind === "split") {
      const host = doc.querySelector<HTMLElement>(".workspace-leaf-content[data-type='file-explorer']");
      if (host && this.#shown(host)) return { root: host, strict: false };
    } else if (surface?.kind === "view" || surface?.kind === "layout") {
      const host = doc.querySelector<HTMLElement>(".workspace-leaf.mod-active");
      if (host && this.#shown(host)) return { root: host, strict: false };
    }
    return { root: doc, strict: false };
  }

  #targetIn(root: ParentNode, step: ModuleTourStep): HTMLElement | null {
    for (const selector of step.selectors) {
      let found: HTMLElement[];
      try { found = [...root.querySelectorAll<HTMLElement>(selector)]; } catch { continue; }
      const shown = found.filter(one => !one.closest(".orbit-coach-card") && this.#shown(one));
      if (!shown.length) continue;
      const chosen = step.label
        ? shown.some(one => this.#hasLabelPart(one, step))
          ? shown.find(one => this.#says(one, step))
          : shown[0]
        : shown[0];
      if (chosen) return chosen;
    }
    if (!step.fallbackAnchor) return null;
    let fallback: HTMLElement[];
    try { fallback = [...root.querySelectorAll<HTMLElement>(step.fallbackAnchor)]; } catch { return null; }
    return fallback.find(one => !one.closest(".orbit-coach-card") && this.#shown(one)) ?? null;
  }

  #targetOf(step: ModuleTourStep, surface: Place | null): HTMLElement | null {
    const doc = this.#deps.ground.win.peek().document;
    const { root, strict } = this.#scopeOf(doc, surface);
    const inScope = this.#targetIn(root, step);
    if (inScope || strict || root === doc) return inScope;
    return this.#targetIn(doc, step);
  }

  #shown(el: HTMLElement): boolean {
    if (!el.isConnected || el.hidden) return false;
    if (typeof el.checkVisibility === "function") return el.checkVisibility();
    const rects = typeof el.getClientRects === "function" ? el.getClientRects() : null;
    return rects ? rects.length > 0 : true;
  }

  #attachTarget(active: Active, target: HTMLElement, index: number): void {
    this.#detachTarget(active);
    active.stepLife?.end();
    active.target = target;
    target.classList.add("orbit-coach-target");
    active.stepLife = active.life.child();
    active.stepLife.on(target, "click", () => {
      active.stepLife?.frame(() => { if (this.#active === active && active.at === index) this.#advance(active); });
    }, { capture: true });
    const sizes = active.stepLife.sizes(() => { this.#place(active); });
    sizes.add(target);
  }

  #show(active: Active, index: number): void {
    if (this.#active !== active) return;
    if (index < 0 || index >= active.steps.length) { this.#finish(active); return; }
    const step = active.steps[index]!, target = this.#targetOf(step, active.surface);
    if (!target) {
      const next = this.#findStep(active.steps, index + 1, 1, active.surface);
      if (next >= 0) { this.#show(active, next); return; }
      this.#finish(active);
      return;
    }
    active.at = index;
    active.side = step.side ?? "bottom";
    this.#attachTarget(active, target, index);
    const parts = active.parts, solo = this.#deps.workspace() !== "team", next = this.#findStep(active.steps, index + 1, 1, active.surface);
    parts.badge.textContent = this.#text(solo && active.def.soloBadge ? active.def.soloBadge : active.def.badge);
    parts.counter.textContent = this.#phrase(words.step, { at: index + 1, of: active.steps.length });
    parts.dots.replaceChildren(...active.steps.map((_, dot) => {
      const mark = parts.card.ownerDocument.createElement("i");
      mark.className = "orbit-coach-dot";
      if (dot === index) mark.dataset.on = "current";
      else if (dot < index) mark.dataset.on = "past";
      return mark;
    }));
    parts.title.textContent = this.#text(solo && step.soloTitle ? step.soloTitle : step.title);
    parts.hint.textContent = this.#phrase(words.button, { name: this.#text(solo && step.soloButtonHint ? step.soloButtonHint : step.buttonHint) });
    parts.intro.textContent = this.#text(step.featureIntro);
    parts.body.textContent = this.#text(solo && step.soloBody ? step.soloBody : step.body);
    parts.card.dataset.side = active.side;
    active.view.value = { back: index > 0, last: next < 0, guide: Boolean(step.guidePage ?? active.def.guidePage) };
    this.#place(active);
    active.life.frame(() => { if (this.#active === active && active.at === index) this.#place(active); });
  }

  #detachTarget(active: Active): void {
    active.target?.classList.remove("orbit-coach-target");
    active.target = null;
  }

  #place(active: Active): void {
    if (this.#active !== active) return;
    const { win, card, parts } = active;
    let target = active.target;
    if (target && (!target.isConnected || !this.#shown(target))) {
      const fresh = this.#targetOf(active.steps[active.at]!, active.surface);
      if (fresh) {
        this.#attachTarget(active, fresh, active.at);
        target = fresh;
      } else {
        this.#detachTarget(active);
        active.stepLife?.end();
        active.stepLife = null;
        target = null;
      }
    }
    const vp = win.visualViewport;
    const vpLeft = vp ? vp.offsetLeft : 0, vpTop = vp ? vp.offsetTop : 0;
    const vpRight = Math.min(win.innerWidth, vp ? vp.offsetLeft + vp.width : win.innerWidth);
    const vpBottom = Math.min(win.innerHeight, vp ? vp.offsetTop + vp.height : win.innerHeight);
    const vw = Math.max(0, vpRight - vpLeft), vh = Math.max(0, vpBottom - vpTop);
    const rightInset = Math.max(0, win.innerWidth - vpRight);
    const bottomInset = Math.max(0, win.innerHeight - vpBottom);
    if (!target || vw < NARROW_PX) {
      card.dataset.docked = "true";
      card.dataset.side = "bottom";
      card.style.left = `${Math.round(vpLeft + MARGIN_PX)}px`;
      card.style.right = `${Math.round(rightInset + MARGIN_PX)}px`;
      card.style.bottom = `${Math.round(bottomInset + MARGIN_PX)}px`;
      card.style.top = "auto";
      parts.arrow.hidden = true;
      return;
    }
    card.dataset.docked = "false";
    const tr = target.getBoundingClientRect(), cr = card.getBoundingClientRect();
    const minX = vpLeft + MARGIN_PX, maxX = Math.max(minX, vpLeft + vw - cr.width - MARGIN_PX);
    const minY = vpTop + MARGIN_PX, maxY = Math.max(minY, vpTop + vh - cr.height - MARGIN_PX);
    const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
    const fits = (side: Side) => side === "bottom" ? tr.bottom + GAP_PX + cr.height <= vpTop + vh - MARGIN_PX
      : side === "top" ? tr.top - GAP_PX - cr.height >= vpTop + MARGIN_PX
        : side === "right" ? tr.right + GAP_PX + cr.width <= vpLeft + vw - MARGIN_PX
          : tr.left - GAP_PX - cr.width >= vpLeft + MARGIN_PX;
    const fallbackOrder: readonly Side[] = active.side === "top" ? ["top", "bottom", "right", "left"]
      : active.side === "left" ? ["left", "right", "bottom", "top"]
        : active.side === "right" ? ["right", "left", "bottom", "top"] : ["bottom", "top", "right", "left"];
    const side = fits(active.side) ? active.side : fallbackOrder.find(fits);
    if (!side) {
      card.dataset.side = "bottom";
      parts.arrow.hidden = true;
      card.style.left = `${Math.round(maxX)}px`;
      card.style.top = `${Math.round(maxY)}px`;
      card.style.right = "auto";
      card.style.bottom = "auto";
      return;
    }
    card.dataset.side = side;
    parts.arrow.hidden = false;
    const rawX = side === "bottom" || side === "top"
      ? tr.left + tr.width / 2 - cr.width / 2
      : side === "right" ? tr.right + GAP_PX : tr.left - GAP_PX - cr.width;
    const rawY = side === "left" || side === "right"
      ? tr.top + tr.height / 2 - cr.height / 2
      : side === "bottom" ? tr.bottom + GAP_PX : tr.top - GAP_PX - cr.height;
    const x = clamp(rawX, minX, maxX);
    const y = clamp(rawY, minY, maxY);
    card.style.left = `${Math.round(x)}px`;
    card.style.top = `${Math.round(y)}px`;
    card.style.right = "auto";
    card.style.bottom = "auto";
    if (side === "bottom" || side === "top") {
      parts.arrow.style.left = `${Math.round(clamp(tr.left + tr.width / 2 - x - ARROW_PX / 2, 12, Math.max(12, cr.width - 12 - ARROW_PX)))}px`;
      parts.arrow.style.top = "";
    } else {
      parts.arrow.style.top = `${Math.round(clamp(tr.top + tr.height / 2 - y - ARROW_PX / 2, 12, Math.max(12, cr.height - 12 - ARROW_PX)))}px`;
      parts.arrow.style.left = "";
    }
  }

  #advance(active: Active): void {
    if (this.#active !== active) return;
    const next = this.#findStep(active.steps, active.at + 1, 1, active.surface);
    if (next >= 0) this.#show(active, next); else this.#finish(active);
  }

  #finish(active: Active): void {
    if (this.#active !== active) return;
    this.#deps.markSeen(active.def.module);
    this.stop();
  }

  #dismiss(active: Active): void {
    if (this.#active !== active) return;
    this.#deps.markSeen(active.def.module);
    this.stop();
  }

  #held(): boolean {
    if (this.#deps.suppressed?.()) return true;
    const doc = this.#deps.ground.win.peek().document;
    return Boolean(doc.querySelector(HELD_SELECTOR));
  }

  #suppressed(kind: GuideSurface["kind"]): boolean {
    if (this.#deps.suppressed?.()) return true;
    const doc = this.#deps.ground.win.peek().document;
    if (doc.querySelector(SHEET_SELECTOR)) return true;
    if (kind === "dialog") return false;
    if (kind === "settings") return Boolean(doc.querySelector("[role='dialog']:not([data-leaving])"));
    return Boolean(doc.querySelector("[role='dialog']:not([data-leaving]), .modal-container"));
  }

  next(): void { const active = this.#active; if (active) this.#advance(active); }
  back(): void {
    const active = this.#active;
    if (!active) return;
    const before = this.#findStep(active.steps, active.at - 1, -1, active.surface);
    if (before >= 0) this.#show(active, before);
  }
  skip(): void { const active = this.#active; if (active) this.#dismiss(active); }
  finish(): void { const active = this.#active; if (active) this.#finish(active); }
  openGuide(): void {
    const active = this.#active;
    if (!active) return;
    const page = active.steps[active.at]!.guidePage ?? active.def.guidePage;
    this.#deps.markSeen(active.def.module);
    this.stop();
    this.#deps.openGuide(page);
  }
  turnOff(): void {
    const active = this.#active;
    if (!active) return;
    this.#deps.turnOff();
    this.#deps.markSeen(active.def.module);
    this.stop();
  }
}
