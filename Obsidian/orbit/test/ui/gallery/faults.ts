import { hintWords } from "../../../src/ui/hint.ts";
import { intersectBounds } from "../../kit/visual/dom.ts";

/** Where the letters of a word stand, not the line box around them. */
const ink = (at: DOMRect) => ({ left: at.left + 1, right: at.right - 1, top: at.top + at.height * 0.12, bottom: at.bottom - at.height * 0.12, width: at.width - 2, height: at.height * 0.76 });

/** What somebody would see at once: parts that run over an edge, cut-off words, words that are hard to read. Everything is measured on what is drawn now. */
export function faults(box: HTMLElement, { edge, page, few = false, aside }: { readonly edge: { readonly left: number; readonly right: number }; readonly page: string; readonly few?: boolean; /** What scrolls sideways on purpose. */ readonly aside?: string }): { readonly wrong: string[]; readonly looked: number } {
  const wrong: string[] = [], say = (element: Element, what: string) => wrong.push(`${what}: ${(element.closest("[data-from]") as HTMLElement | null)?.dataset.from ?? ""} ${element.getAttribute("class")?.replaceAll("orbit ", "") || element.localName} ${element.textContent!.slice(0, 30)}`);
  let looked = 0;
  const known = new Map<Element, readonly string[] | null>();
  /** The colors below an element, the lowest first; null where something is faded and no color can be named. */
  const below = (element: Element): readonly string[] | null => {
    let found = known.get(element);
    if (found === undefined) {
      const { opacity, backgroundColor } = getComputedStyle(element), above = element.parentElement ? below(element.parentElement) : [];
      known.set(element, found = opacity !== "1" || !above ? null : backgroundColor === "rgba(0, 0, 0, 0)" ? above : [...above, backgroundColor]);
    }
    return found;
  };
  for (const element of box.querySelectorAll<HTMLElement>(".orbit")) {
    const style = getComputedStyle(element);
    if (style.visibility !== "visible" || style.display !== "contents" && !element.getClientRects().length || style.clipPath === "inset(50%)" || element.closest("[data-unseen], [hidden]") || element.parentElement!.closest("svg")) continue;
    looked += 1;
    const hidden = element.closest(".orbit-unfolding-action-words, .orbit-toolbar") && matchMedia("(hover: hover)").matches;
    const at = element.getBoundingClientRect(), apart = aside !== undefined && element.closest(aside) !== null;
    if (!hidden && !apart && (at.right > edge.right || at.left < edge.left)) say(element, `runs over by ${Math.round(Math.max(at.right - edge.right, edge.left - at.left))}`);
    if (!apart && style.overflowX !== "visible" && element.scrollWidth > element.clientWidth + 1) {
      const words = element.innerText.trim();
      if (style.textOverflow !== "ellipsis" || !words || !hintWords(element)?.includes(words)) say(element, "cut off");
    }
    if (few && element.matches("button, input, select, textarea, a[href], [role=button], [role=link], [role=tab], [role=radio], [role=switch], [role=checkbox], [role=menuitem], [role=option], [role=menuitemcheckbox], [role=menuitemradio]") && !hidden && Math.min(at.width, at.height) < (matchMedia("(hover: none)").matches ? 44 : 24)) say(element, `a target of ${Math.round(at.width)} by ${Math.round(at.height)}`);
    if (![...element.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim())) continue;
    const grounds = below(element);
    if (!grounds) continue;
    const value = contrast(paint([page, ...grounds, style.color]), paint([page, ...grounds]));
    if (value < 4.5) say(element, `contrast ${value.toFixed(2)}`);
  }
  for (const picture of box.querySelectorAll("svg")) {
    const frame = picture.getBoundingClientRect();
    const words = [...picture.querySelectorAll("text")]
      .filter(text => text.closest("svg") === picture && !text.closest("[data-unseen], [hidden]") && getComputedStyle(text).visibility === "visible")
      .map(text => ({ text, at: text.getBoundingClientRect() }))
      .filter(({ at }) => at.width > 0 && at.height > 0);
    for (const [index, one] of words.entries()) {
      looked += 1;
      const over = Math.max(frame.left - one.at.left, one.at.right - frame.right, frame.top - one.at.top, one.at.bottom - frame.bottom);
      if (over > 1) say(one.text, `runs over the picture by ${Math.round(over)}`);
      for (const other of words.slice(index + 1)) {
        const hit = intersectBounds(ink(one.at), ink(other.at));
        if (hit && hit.width > 2 && hit.height > 2) say(one.text, `lies over ${other.text.textContent}`);
      }
    }
  }
  return { wrong, looked };
}

const mixed = new Map<string, number[]>();
let pen: CanvasRenderingContext2D | null = null;
/** The color that is seen when these lie over each other, the last one on top. */
function paint(colors: string[]) {
  const key = colors.join("|"), known = mixed.get(key);
  if (known) return known;
  pen ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
  for (const color of colors) { pen.fillStyle = color; pen.fillRect(0, 0, 1, 1); }
  const rgb = [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3);
  mixed.set(key, rgb);
  return rgb;
}
const light = (rgb: number[]) => { const [r, g, b] = rgb.map(value => { const part = value / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: number[], b: number[]) => { const [high, low] = [light(a), light(b)].sort((x, y) => y - x) as [number, number]; return (high + 0.05) / (low + 0.05); };
