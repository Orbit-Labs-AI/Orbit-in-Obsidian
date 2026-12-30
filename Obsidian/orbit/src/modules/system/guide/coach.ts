import { moduleSeenKey, type GuideSurface, type ModuleTourDef, type ModuleTourStep } from "../../../contracts/system-guide.ts";
import type { Name } from "../../../kernel/index.ts";
import { ActionRow, Button, fill, h, Icon, keyboardRaised, Life, popover, sentence, toast, UnfoldingAction, type Ground, type Words } from "../../../ui/index.ts";
import { moduleTours } from "./module-tours.ts";

const SHEET_SELECTOR = ".orbit-layer:not([data-leaving]) .orbit-setting-sheet, .orbit-dialog:not([data-leaving]) .orbit-setting-sheet";
const STANDING_SELECTOR = ".orbit-layer[data-kind='menu']:not([data-leaving]), .orbit-layer[data-kind='popover']:not([data-leaving]), .menu, .suggestion-container, .prompt";
const WRITING_SELECTOR = 'input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), textarea, select, [contenteditable="true"], .cm-content';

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
  at: ["{at} / {of}", "{at} / {of}"],
  pressLine: ["{sign}{press}", "{sign}{press}"],
  skipGuide: ["跳过引导", "Skip this guide"],
  guide: ["指南", "Guide"],
  back: ["上一步", "Back"],
  next: ["下一步", "Next"],
  done: ["完成", "Done"],
  actions: ["引导操作", "Guide actions"],
  skipped: ["已跳过。进入其他模块时仍会提示。", "Skipped. Guides still appear when you enter other modules."],
  dontAsk: ["不再提示", "Don't show again"],
} satisfies Record<string, Words>;

const pair = ({ zh, en }: Name): Words => [zh, en];

type Place = { readonly kind: GuideSurface["kind"]; readonly id: string };
type CardHandle = ReturnType<ReturnType<typeof popover>>;
interface Active {
  readonly def: ModuleTourDef;
  readonly surface: Place | null;
  readonly steps: readonly ModuleTourStep[];
  readonly life: Life;
  card: CardHandle;
  target: HTMLElement | null;
  stepLife: Life | null;
  at: number;
  reanchors: number;
}

export class ModuleCoach {
  readonly #deps: CoachDeps;
  readonly #tours: readonly ModuleTourDef[];
  readonly #life: Life;
  #active: Active | null = null;
  #pending: { readonly def: ModuleTourDef; readonly place: Place } | null = null;
  #skipToast: { close: () => void; readonly open: boolean } | null = null;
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
    if (!defs.length || !this.#deps.autoOn()) return;
    const def = defs.find(one => !this.#deps.seen().has(moduleSeenKey(one.module)));
    if (!def) return;
    const place: Place = { kind: change.kind, id: change.id };
    const turn = ++this.#turn;
    this.#pending = { def, place };
    const attempt = (left: number, wait = 0, slides = 40) => {
      if (turn !== this.#turn || this.#active || !this.#deps.autoOn()) {
        if (turn === this.#turn) this.#pending = null;
        return;
      }
      if (wait > 0) {
        this.#life.frame(() => { attempt(left, wait - 1, slides); });
        return;
      }
      if (change.kind === "settings" && slides > 0 && this.#deps.ground.win.peek().document.querySelector(".modal.mod-settings .setting-page.is-sliding")) {
        this.#life.frame(() => { attempt(left, 0, slides - 1); });
        return;
      }
      if (!this.#blocked(change.kind) && this.start(def.module, place)) return;
      if (left > 1) this.#life.frame(() => { attempt(left - 1, 0, slides); });
      else if (turn === this.#turn) this.#pending = null;
    };
    this.#life.frame(() => { attempt(12, change.kind === "settings" ? 2 : 0); });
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
    if (this.#phone() && keyboardRaised(this.#deps.ground.win.peek())) return false;
    const steps = this.#availableSteps(def, surface);
    if (!steps.length) return false;
    this.stop();
    this.#skipToast?.close();
    this.#skipToast = null;
    const life = this.#life.child();
    const active: Active = { def, surface, steps, life, card: null, target: null, stepLife: null, at: 0, reanchors: 0 };
    life.own(() => {
      this.#detachTarget(active);
      active.stepLife?.end();
      active.stepLife = null;
      active.card?.close("done");
      active.card = null;
    });
    this.#active = active;
    this.#show(active, 0);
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
    this.#skipToast?.close();
    this.#skipToast = null;
    this.#life.end();
  }

  #phone(): boolean { return this.#deps.ground.host.hands.peek().form === "phone"; }
  #language(): "zh" | "en" { return this.#deps.ground.host.language.peek(); }
  #text(name: Name): string { return this.#language() === "zh" ? name.zh : name.en; }

  #availableSteps(def: ModuleTourDef, surface: Place | null): readonly ModuleTourStep[] {
    const solo = this.#deps.workspace() !== "team", phone = this.#phone();
    return def.steps.filter(step => {
      if (step.teamOnly && solo) return false;
      if (step.desktopOnly && phone) return false;
      return this.#targetOf(step, surface) !== null;
    });
  }

  #findStep(steps: readonly ModuleTourStep[], from: number, delta: 1 | -1, surface: Place | null): number {
    for (let at = from; at >= 0 && at < steps.length; at += delta) if (this.#targetOf(steps[at]!, surface)) return at;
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

  #says(element: HTMLElement, label: Name, labelSelector?: string): boolean {
    const want = this.#norm(this.#text(label));
    const has = (node: Element) => this.#norm(node.textContent) === want || this.#norm(node.getAttribute("data-words")) === want;
    if (!labelSelector) return has(element);
    let parts: Element[];
    try { parts = [...element.querySelectorAll(labelSelector)]; } catch { return false; }
    return parts.some(has);
  }

  #scopeOf(doc: Document, surface: Place | null): { readonly root: ParentNode; readonly strict: boolean } {
    if (surface?.kind === "settings") {
      const host = doc.querySelector<HTMLElement>(".modal.mod-settings");
      if (host && this.#shown(host)) {
        const active = [...host.querySelectorAll<HTMLElement>(".setting-page")].filter(one => this.#shown(one)).at(-1)
          ?? [...host.querySelectorAll<HTMLElement>(".vertical-tab-content")].filter(one => this.#shown(one)).at(-1);
        return { root: active ?? host, strict: true };
      }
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
    const usePhone = this.#phone() && step.phone !== undefined;
    const selectors = usePhone ? step.phone!.selectors : step.selectors;
    const label = usePhone ? step.phone!.label : step.label;
    const labelSelector = usePhone ? step.phone!.labelSelector : step.labelSelector;
    for (const selector of selectors) {
      let found: HTMLElement[];
      try { found = [...root.querySelectorAll<HTMLElement>(selector)]; } catch { continue; }
      const shown = found.filter(one => !one.closest(".orbit-layer[data-kind='popover']") && this.#shown(one));
      if (!shown.length) continue;
      if (label) {
        const matched = shown.find(one => this.#says(one, label, labelSelector));
        if (matched) return matched;
        continue;
      }
      return shown[0]!;
    }
    return null;
  }

  #targetOf(step: ModuleTourStep, surface: Place | null): HTMLElement | null {
    if (step.desktopOnly && this.#phone()) return null;
    const doc = this.#deps.ground.win.peek().document;
    const { root, strict } = this.#scopeOf(doc, surface);
    const inScope = this.#targetIn(root, step);
    if (inScope || strict || root === doc) return inScope;
    return this.#targetIn(doc, step);
  }

  #shown(el: HTMLElement): boolean {
    if (!el.isConnected || el.hidden) return false;
    if (typeof el.checkVisibility === "function") return el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true });
    const rects = typeof el.getClientRects === "function" ? el.getClientRects() : null;
    return rects ? rects.length > 0 : true;
  }

  #attachTarget(active: Active, target: HTMLElement, index: number): void {
    this.#detachTarget(active);
    active.stepLife?.end();
    active.target = target;
    target.classList.add("orbit-guide-pointed");
    active.stepLife = active.life.child();
    active.stepLife.on(target, "click", () => {
      active.stepLife?.frame(() => { if (this.#active === active && active.at === index) this.#advance(active); });
    }, { capture: true });
  }

  #detachTarget(active: Active): void {
    active.target?.classList.remove("orbit-guide-pointed");
    active.target = null;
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
    if (active.at !== index) active.reanchors = 0;
    active.at = index;
    const solo = this.#deps.workspace() !== "team";
    const usePhone = this.#phone() && step.phone !== undefined;
    const title = pair(solo && step.soloTitle ? step.soloTitle : step.title);
    const what = pair(solo && step.soloWhat ? step.soloWhat : step.what);
    const press = pair(usePhone
      ? solo && step.phone!.soloPress ? step.phone!.soloPress : step.phone!.press
      : solo && step.soloPress ? step.soloPress : step.press);
    const icon = usePhone && step.phone!.icon ? step.phone!.icon : step.icon;
    const hasBack = this.#findStep(active.steps, index - 1, -1, active.surface) >= 0;
    const isLast = this.#findStep(active.steps, index + 1, 1, active.surface) < 0;
    const hasGuide = Boolean(step.guidePage ?? active.def.guidePage);
    const aside = fill(words.at, { at: index + 1, of: active.steps.length });
    const turn = ++this.#turn;
    const stands = () => this.#turn === turn && this.#active === active;
    const before = active.card;
    target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    active.card = popover({
      title,
      aside: () => aside,
      close: words.skipGuide,
      stays: true,
      quiet: true,
      side: step.side ?? "below",
      align: "start",
      draw: () => [
        sentence(what, {}),
        sentence(words.pressLine, { sign: h(Icon, { name: icon }), press }),
        h(ActionRow, {
          label: words.actions,
          end: [
            hasBack && h(UnfoldingAction, { key: "back", icon: "arrow-left", label: words.back, toward: "start", onPress: () => { this.back(); } }),
            h(Button, { key: "next", label: isLast ? words.done : words.next, tone: "main", onPress: () => { if (isLast) this.finish(); else this.next(); } }),
          ],
        },
        hasGuide && h(UnfoldingAction, { key: "guide", icon: "book-open", label: words.guide, toward: "end", onPress: () => { this.openGuide(); } })),
      ],
      onClose: reason => {
        if (!stands()) return;
        if (reason === "anchor") {
          active.life.frame(() => {
            if (!stands()) return;
            const fresh = this.#targetOf(step, active.surface);
            if (!fresh) { this.#advance(active); return; }
            if (fresh !== target) { active.reanchors = 0; this.#show(active, index); return; }
            const win = this.#deps.ground.win.peek(), rect = fresh.getBoundingClientRect();
            const inView = rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < win.innerHeight && rect.right > 0 && rect.left < win.innerWidth;
            if (inView && active.reanchors < 3) { active.reanchors += 1; this.#show(active, index); }
            else this.stop();
          });
        } else if (reason === "closed" || reason === "escape" || reason === "back") {
          this.#dismiss(active);
        } else if (reason === "owner" || reason === "window") {
          this.stop();
        }
      },
    })({ at: target, ground: this.#deps.ground, life: active.life });
    before?.close("replaced");
    if (stands()) this.#attachTarget(active, target, index);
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
    const notify = this.#deps.autoOn();
    this.#deps.markSeen(active.def.module);
    this.stop();
    if (notify) {
      this.#skipToast = toast(this.#deps.ground, {
        key: "system.module-guide-skipped",
        text: words.skipped,
        action: { label: words.dontAsk, onPress: () => { this.#deps.turnOff(); } },
      });
    }
  }

  #blocked(kind: GuideSurface["kind"]): boolean {
    if (this.#deps.suppressed?.()) return true;
    const win = this.#deps.ground.win.peek(), doc = win.document;
    if (this.#phone() && keyboardRaised(win)) return true;
    if (doc.querySelector(SHEET_SELECTOR)) return true;
    if ([...doc.querySelectorAll<HTMLElement>(STANDING_SELECTOR)].some(one => this.#shown(one))) return true;
    if ([...doc.querySelectorAll<HTMLElement>(".orbit-toast-card:not([data-waits]):is([data-lasting], [data-tone='crit'], [data-tone='warn']:has(.orbit-toast-actions .orbit-button))")].some(one => this.#shown(one))) return true;
    const focused = doc.activeElement as HTMLElement | null;
    if (focused && focused.matches?.(WRITING_SELECTOR)) {
      const emptySettingsInput = kind === "settings" && focused.matches(".orbit-setting-find input, .modal.mod-settings input") && (focused as HTMLInputElement).value === "";
      if (!emptySettingsInput) return true;
    }
    if (kind === "dialog") return Boolean(doc.querySelector(".modal-container"));
    if (kind === "settings") return Boolean(doc.querySelector(".orbit-layer[data-kind='dialog']:not([data-leaving]), .orbit-dialog:not([data-leaving])"));
    return Boolean(doc.querySelector("[role='dialog']:not([data-leaving]), .orbit-dialog:not([data-leaving]), .modal-container"));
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
