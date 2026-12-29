import type { GuideHost, GuidePlace } from "../../../contracts/system-guide.ts";
import { openGuide } from "../../../contracts/system-reader.ts";
import type { Name, Stay } from "../../../kernel/index.ts";
import { ActionRow, Button, fill, h, popover, sentence, state, toast, type Life, type Words } from "../../../ui/index.ts";
import type { Doing } from "./commenting.ts";
import { stops, type Stop } from "./stops.ts";
import { Tour, type Ending, type Shown, type Stage } from "./tour.ts";

const words = {
  tour: ["界面导览", "Tour"],
  at: ["{at}/{of}", "{at} of {of}"],
  menu: ["在这个菜单里。{says}", "In this menu. {says}"],
  sidebar: ["在这个侧边栏里。{says}", "In this sidebar. {says}"],
  back: ["上一处", "Back"],
  next: ["下一处", "Next"],
  done: ["完成", "Done"],
  left: ["导览停在“{stop}”，可以随时在指南里继续。", "The tour stopped at “{stop}”. Go on whenever you like from the guide."],
} satisfies Record<string, Words>;
const pair = ({ zh, en }: Name): Words => [zh, en];

/** The tour in the first window, where the signs stand. It holds the one card and all that follows the tour, and ends them together. */
export class Walk implements Stage {
  readonly stops = stops;
  readonly #ui: Doing["ui"];
  readonly #host: GuideHost;
  readonly #stay: Stay;
  readonly #seen: () => ReadonlySet<string>;
  readonly #note: (stop: Stop) => void;
  readonly #over: () => void;
  readonly #life: Life;
  readonly #shown = state<Shown | null>(null);
  readonly #inside = state<GuidePlace["inside"]>(undefined);
  readonly #tour: Tour;
  #card: ReturnType<ReturnType<typeof popover>> = null;
  /** Which opening of a card counts: the last one. */
  #turn = 0;
  #pointed: Element | null = null;

  constructor({ ui, host, stay, seen, note, over }: {
    readonly ui: Doing["ui"]; readonly host: GuideHost; readonly stay: Stay;
    readonly seen: () => ReadonlySet<string>; readonly note: (stop: Stop) => void; readonly over: () => void;
  }) {
    this.#ui = ui;
    this.#host = host;
    this.#stay = stay;
    this.#seen = seen;
    this.#note = note;
    this.#over = over;
    this.#life = ui.host.life.child();
    this.#tour = new Tour(this);
  }

  begin(): boolean {
    if (!this.#tour.begin()) { this.#life.end(); return false; }
    this.#life.own(this.#stay.rights(() => { this.#tour.look(); }));
    return true;
  }

  /** Brings the card forward for whoever starts the tour while it is under way. */
  again() { if (this.#tour.stop) this.#open(this.#tour.stop); }
  stop() { this.#tour.leave("stopped"); }

  can({ by }: Stop) { return this.#stay.may(by).yes; }
  seen() { return this.#seen(); }
  note(stop: Stop) { this.#note(stop); }

  show(shown: Shown) {
    const before = this.#shown.peek();
    this.#shown.value = shown;
    if (before?.stop !== shown.stop) this.#open(shown.stop);
  }

  ended(how: Ending, stop: Stop) {
    const { home } = this.#ui.host, guide = () => this.#stay.call(openGuide, {});
    this.#shown.value = null;
    this.#card?.close();
    this.#point(null);
    this.#life.end();
    this.#over();
    if (how === "finished") guide().then(undefined, (error: unknown) => { this.#ui.host.report(error); });
    if (how === "left") toast(home, {
      key: "system.tour", text: fill(words.left, { stop: this.#stay.say(stop.name) }), action: { label: pair(openGuide.name), onPress: guide },
    });
  }

  #open(stop: Stop, lost?: Element) {
    const place = this.#host.places(this.#stay.say(stop.by.name)).find(({ at }) => at !== lost);
    if (!place) { this.#tour.leave(); return; }
    const { at, side, sign, inside } = place;
    const turn = ++this.#turn, stands = () => this.#turn === turn && this.#shown.peek()?.stop === stop, before = this.#card;
    this.#inside.value = inside;
    this.#card = popover({
      title: pair(stop.name), aside: () => this.#far(stop), stays: true, side, align: at === sign ? "start" : "end", draw: () => this.#draw(stop),
      onClose: reason => {
        if (!stands()) return;
        if (reason === "anchor") this.#life.frame(() => { if (stands()) this.#open(stop, at); });
        else if (reason !== "done" && reason !== "replaced") this.#tour.leave(reason === "owner" || reason === "window" ? "stopped" : "left");
      },
    })({ at, ground: this.#ui.host.home, life: this.#life });
    before?.close();
    if (stands()) this.#point(sign);
  }

  #point(at: Element | null) {
    this.#pointed?.classList.remove("orbit-guide-pointed");
    at?.classList.add("orbit-guide-pointed");
    this.#pointed = at;
  }

  #try({ by, tries }: Stop) { return tries ? tries.act({ stay: this.#stay, ui: this.#ui, host: this.#host }) : this.#stay.call(by, {}); }

  #far(stop: Stop) {
    const shown = this.#shown.value;
    return shown?.stop === stop ? fill(words.at, { at: shown.at, of: shown.of }) : undefined;
  }

  #draw(stop: Stop) {
    const shown = this.#shown.value, inside = this.#inside.value;
    if (shown?.stop !== stop) return null;
    const { back, last } = shown, says = pair(this.#stay.workspace.kind === "team" ? stop.team ?? stop.says : stop.says);
    return [
      inside ? sentence(words[inside], { says }) : sentence(says, {}),
      h(ActionRow, {
        label: words.tour,
        end: h(Button, { label: last ? words.done : words.next, tone: "main", onPress: () => { this.#tour.next(); } }),
      },
      h(Button, { label: pair(stop.tries?.name ?? stop.by.name), onPress: () => this.#try(stop) }),
      back && h(Button, { label: words.back, onPress: () => { this.#tour.back(); } })),
    ];
  }
}
