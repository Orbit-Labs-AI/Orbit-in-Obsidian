import { moduleSeenKey, type GuideSurface, type ModuleTourDef, type ModuleTourStep } from "../../../contracts/system-guide.ts";
import type { Name } from "../../../kernel/index.ts";
import { ActionRow, Button, fill, h, Life, mount, state, type Ground, type Mounted, type State, type Words } from "../../../ui/index.ts";
import { moduleTours } from "./module-tours.ts";

const NARROW_PX = 640, MARGIN_PX = 8, GAP_PX = 12, ARROW_PX = 10;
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
  readonly surface: { readonly kind: GuideSurface["kind"]; readonly id: string } | null;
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
  #turn = 0;

  constructor(deps: CoachDeps) {
    this.#deps = deps;
    this.#tours = deps.tours ?? moduleTours;
    this.#life = new Life(deps.ground);
  }

  active(): boolean { return this.#active !== null; }

  surface(change: GuideSurface): void {
    const turn = ++this.#turn;
    if (!change.open) {
      if (this.#active?.surface?.kind === change.kind && this.#active.surface.id === change.id) this.stop();
      return;
    }
    if (this.#active?.surface?.kind === change.kind && this.#active.surface.id === change.id) return;
    if (this.#active) this.stop();
    const defs = this.#tours.filter(def => this.#here(def, change));
    if (!defs.length || !this.#deps.autoOn() || this.#suppressed(change.kind)) return;
    const def = defs.find(one => !this.#deps.seen().has(moduleSeenKey(one.module)));
    if (!def) return;
    const attempt = (left: number) => {
      if (turn !== this.#turn || this.#active || !this.#deps.autoOn() || this.#suppressed(change.kind)) return;
      if (this.start(def.module, { kind: change.kind, id: change.id })) return;
      if (left > 1) this.#life.frame(() => { attempt(left - 1); });
    };
    this.#life.frame(() => { attempt(12); });
  }

  startSoon(module: string, frames = 24): void {
    const def = this.#tours.find(one => one.module === module);
    const place = def?.places?.[0] ?? (def?.viewIds[0] ? { kind: "view" as const, id: def.viewIds[0] } : undefined);
    const attempt = (left: number) => {
      if (this.#active || this.start(module, place ?? null)) return;
      if (left > 1) this.#life.frame(() => { attempt(left - 1); });
    };
    attempt(frames);
  }

  start(module: string, surface: { readonly kind: GuideSurface["kind"]; readonly id: string } | null = null): boolean {
    const def = this.#tours.find(one => one.module === module);
    if (!def) return false;
    this.stop();
    const solo = this.#deps.workspace() !== "team";
    const steps = def.steps.filter(one => !(one.teamOnly && solo));
    const first = this.#findStep(steps, 0, 1);
    if (first < 0) return false;
    const win = this.#deps.ground.win.peek();
    const parts = this.#makeParts(win.document, def.module);
    const view = state<ActionsView>({ back: false, last: false, guide: false });
    const mounted = mount(this.#deps.ground.host, parts.actions, () => this.#drawActions(view.value));
    const life = this.#life.child();
    const active: Active = { def, surface, steps, life, card: parts.card, view, mounted, parts, win, target: null, stepLife: null, at: first, side: steps[first]!.side ?? "bottom" };
    win.document.body.appendChild(parts.card);
    life.on(win, "resize", () => { this.#place(active); });
    life.on(win, "scroll", () => { this.#place(active); }, { capture: true });
    life.on(win, "keydown", event => {
      if (event.key !== "Escape" || this.#held()) return;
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
    const active = this.#active;
    if (!active) return;
    this.#active = null;
    active.life.end();
  }

  destroy(): void {
    this.#turn += 1;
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
    const head = make("header", "orbit-coach-head"), badge = make("span", "orbit-coach-badge"), counter = make("span", "orbit-coach-step"), dots = make("span", "orbit-coach-dots");
    dots.setAttribute("aria-hidden", "true");
    head.append(badge, counter, dots);
    const title = make("h3", "orbit-coach-title");
    title.id = `orbit-coach-title-${module}`;
    card.setAttribute("aria-labelledby", title.id);
    const hint = make("span", "orbit-coach-hint"), intro = make("p", "orbit-coach-intro"), body = make("p", "orbit-coach-text"), actions = make("div", "orbit-coach-actions"), arrow = make("span", "orbit-coach-arrow");
    arrow.setAttribute("aria-hidden", "true");
    card.append(head, title, hint, intro, body, actions, arrow);
    return { card, badge, counter, dots, title, hint, intro, body, actions, arrow };
  }

  #findStep(steps: readonly ModuleTourStep[], from: number, step: 1 | -1): number {
    for (let at = from; at >= 0 && at < steps.length; at += step) if (this.#targetOf(steps[at]!)) return at;
    return -1;
  }

  #here(def: ModuleTourDef, change: GuideSurface): boolean {
    if (change.kind === "view" && def.viewIds.includes(change.id)) return true;
    return Boolean(def.places?.some(place => place.kind === change.kind && place.id === change.id));
  }

  #norm(text: string | null | undefined): string { return (text ?? "").replace(/\s+/g, " ").trim(); }

  #says(element: HTMLElement, step: ModuleTourStep): boolean {
    if (!step.label) return true;
    const want = this.#norm(this.#text(step.label));
    const has = (node: Element) => this.#norm(node.textContent) === want || this.#norm(node.getAttribute("data-words")) === want;
    if (!step.labelSelector) return has(element);
    let parts: Element[];
    try { parts = [...element.querySelectorAll(step.labelSelector)]; } catch { return false; }
    return parts.some(has);
  }

  #targetOf(step: ModuleTourStep): HTMLElement | null {
    const doc = this.#deps.ground.win.peek().document;
    for (const selector of step.selectors) {
      let found: HTMLElement[];
      try { found = [...doc.querySelectorAll<HTMLElement>(selector)]; } catch { continue; }
      const shown = found.filter(one => !one.closest(".orbit-coach-card") && this.#shown(one));
      const chosen = step.label ? shown.find(one => this.#says(one, step)) : shown[0];
      if (chosen) return chosen;
    }
    if (!step.fallbackAnchor) return null;
    let fallback: HTMLElement[];
    try { fallback = [...doc.querySelectorAll<HTMLElement>(step.fallbackAnchor)]; } catch { return null; }
    return fallback.find(one => !one.closest(".orbit-coach-card") && this.#shown(one)) ?? null;
  }

  #shown(el: HTMLElement): boolean {
    if (!el.isConnected || el.hidden) return false;
    if (typeof el.checkVisibility === "function") return el.checkVisibility();
    const rects = typeof el.getClientRects === "function" ? el.getClientRects() : null;
    return rects ? rects.length > 0 : true;
  }

  #show(active: Active, index: number): void {
    if (this.#active !== active) return;
    if (index < 0 || index >= active.steps.length) { this.#finish(active); return; }
    const step = active.steps[index]!, target = this.#targetOf(step);
    if (!target) {
      const next = this.#findStep(active.steps, index + 1, 1);
      if (next >= 0) { this.#show(active, next); return; }
      this.#finish(active);
      return;
    }
    this.#detachTarget(active);
    active.stepLife?.end();
    active.at = index;
    active.side = step.side ?? "bottom";
    active.target = target;
    target.classList.add("orbit-coach-target");
    active.stepLife = active.life.child();
    active.stepLife.on(target, "click", () => { this.#advance(active); }, { capture: true });
    const parts = active.parts, solo = this.#deps.workspace() !== "team", next = this.#findStep(active.steps, index + 1, 1);
    parts.badge.textContent = this.#text(active.def.badge);
    parts.counter.textContent = this.#phrase(words.step, { at: index + 1, of: active.steps.length });
    parts.dots.replaceChildren(...active.steps.map((_, dot) => {
      const mark = parts.card.ownerDocument.createElement("i");
      mark.className = "orbit-coach-dot";
      if (dot === index) mark.dataset.on = "current";
      else if (dot < index) mark.dataset.on = "past";
      return mark;
    }));
    parts.title.textContent = this.#text(step.title);
    parts.hint.textContent = this.#phrase(words.button, { name: this.#text(step.buttonHint) });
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
    const { win, card, parts, target } = active;
    const vw = win.innerWidth, vh = win.innerHeight;
    if (!target || vw < NARROW_PX) {
      card.dataset.docked = "true";
      card.dataset.side = "bottom";
      card.style.left = `${MARGIN_PX}px`;
      card.style.right = `${MARGIN_PX}px`;
      card.style.bottom = `${MARGIN_PX}px`;
      card.style.top = "auto";
      parts.arrow.hidden = true;
      return;
    }
    card.dataset.docked = "false";
    parts.arrow.hidden = false;
    const tr = target.getBoundingClientRect(), cr = card.getBoundingClientRect();
    const fits = (side: Side) => side === "bottom" ? tr.bottom + GAP_PX + cr.height <= vh - MARGIN_PX
      : side === "top" ? tr.top - GAP_PX - cr.height >= MARGIN_PX
        : side === "right" ? tr.right + GAP_PX + cr.width <= vw - MARGIN_PX
          : tr.left - GAP_PX - cr.width >= MARGIN_PX;
    const fallbackOrder: readonly Side[] = active.side === "top" ? ["top", "bottom", "right", "left"]
      : active.side === "left" ? ["left", "right", "bottom", "top"]
        : active.side === "right" ? ["right", "left", "bottom", "top"] : ["bottom", "top", "right", "left"];
    const side = fits(active.side) ? active.side : fallbackOrder.find(fits) ?? active.side;
    card.dataset.side = side;
    const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
    const x = side === "bottom" || side === "top"
      ? clamp(tr.left + tr.width / 2 - cr.width / 2, MARGIN_PX, Math.max(MARGIN_PX, vw - cr.width - MARGIN_PX))
      : side === "right" ? tr.right + GAP_PX : tr.left - GAP_PX - cr.width;
    const y = side === "left" || side === "right"
      ? clamp(tr.top + tr.height / 2 - cr.height / 2, MARGIN_PX, Math.max(MARGIN_PX, vh - cr.height - MARGIN_PX))
      : side === "bottom" ? tr.bottom + GAP_PX : tr.top - GAP_PX - cr.height;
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
    const next = this.#findStep(active.steps, active.at + 1, 1);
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
    return Boolean(doc.querySelector(".orbit-dialog .orbit-setting-sheet, [role='dialog']:not([data-leaving]), .modal-container, .orbit-layer:not([data-leaving])"));
  }

  #suppressed(kind: GuideSurface["kind"]): boolean {
    if (this.#deps.suppressed?.()) return true;
    const doc = this.#deps.ground.win.peek().document;
    if (doc.querySelector(".orbit-dialog .orbit-setting-sheet")) return true;
    if (kind === "dialog") return false;
    if (kind === "settings") return Boolean(doc.querySelector("[role='dialog']:not([data-leaving])"));
    return Boolean(doc.querySelector("[role='dialog']:not([data-leaving]), .modal-container"));
  }

  next(): void { const active = this.#active; if (active) this.#advance(active); }
  back(): void {
    const active = this.#active;
    if (!active) return;
    const before = this.#findStep(active.steps, active.at - 1, -1);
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
