import { isStillCellObject, stillTextToRuns, type Still, type StillCell, type StillDocument, type StillImageData, type StillRun, type StillText } from "../../shared/still.ts";
import type { StillTheme } from "../../shared/still-theme.ts";
import type { Formula } from "../../platform/export-adapter.ts";
import type { Life } from "../../ui/index.ts";
import type { Drawings } from "./run.ts";

/** More is not drawn: it is a look at the document, and a long one must not hold up the window. */
const MOST = 150;
const MARKS = [["bold", "b"], ["italic", "i"], ["underline", "u"], ["struck", "s"], ["highlight", "mark"], ["code", "code"], ["sup", "sup"], ["sub", "sub"]] as const;

/** The document as Word will show it: the same blocks, fonts and sizes, without pages. False if it goes on after what is drawn. */
export function drawSheet(place: HTMLElement, life: Life, { blocks, footnotes = [] }: StillDocument, { fonts, sizes, colors, spacing }: StillTheme, formula: Formula, later: Drawings): boolean {
  const add = <K extends keyof HTMLElementTagNameMap>(to: HTMLElement, tag: K, text = "") => {
    const node = place.ownerDocument.createElement(tag);
    node.className = "orbit";
    node.textContent = text;
    to.append(node);
    return node;
  };
  const family = ({ latin, eastAsia }: Pick<StillTheme["fonts"], "latin" | "eastAsia">) => [latin, eastAsia].flatMap(({ primary, fallback }) => [`"${primary}"`, `"${fallback}"`]).join(", ");
  const picture = (to: HTMLElement, data: StillImageData, says: string, width: number) => {
    const image = add(to, "img"), url = URL.createObjectURL(new Blob([data.kind === "svg" ? data.svg : data.bytes.slice()], { type: data.kind === "svg" ? "image/svg+xml" : `image/${data.kind === "jpg" ? "jpeg" : data.kind}` }));
    life.own(() => { URL.revokeObjectURL(url); });
    image.src = url;
    image.alt = says;
    image.width = width;
  };
  const run = (to: HTMLElement, one: StillRun) => {
    if (one.is === "text") {
      let inner = to;
      for (const [mark, tag] of MARKS) if (one[mark]) inner = add(inner, tag);
      inner.append(one.text);
    } else if (one.is === "link") {
      const link = add(to, "u");
      link.style.color = colors.link;
      write(link, one.runs);
    } else if (one.is === "footnote") add(to, "sup", String(footnotes.findIndex(({ id }) => id === one.id) + 1));
    else if (one.is === "math") to.append(formula(one.latex, false));
    else if (one.is === "picture") picture(to, one.data, one.says, one.widthPx);
    else add(to, "br");
  };
  const write = (to: HTMLElement, text: StillText) => { for (const one of stillTextToRuns(text)) run(to, one); return to; };
  const row = (to: HTMLElement, tag: "th" | "td", cells: readonly StillCell[], align: readonly string[]) => {
    const line = add(to, "tr");
    cells.forEach((cell, index) => {
      const own = isStillCellObject(cell) ? cell : { content: cell }, box = add(line, tag);
      box.colSpan = own.colSpan ?? 1;
      box.rowSpan = own.rowSpan ?? 1;
      box.style.textAlign = own.align ?? align[index] ?? "";
      write(box, own.content);
    });
  };
  /** One after the other, so that a page full of diagrams never holds up the window. */
  let turn = Promise.resolve();
  const drawLater = (to: HTMLElement, draw: () => Promise<Still>) => { turn = turn.then(async () => { if (life.ended) return; const drawn = await draw(); if (!life.ended) block(to, drawn); }); };
  const all = (to: HTMLElement, some: readonly Still[]) => { for (const one of some) block(to, one); };
  const block = (to: HTMLElement, one: Still): void => {
    switch (one.is) {
      case "title": case "heading": {
        const level = one.is === "title" ? 1 : one.level, head = write(add(to, "p"), one.is === "title" ? one.text : one.content);
        head.dataset.level = String(level);
        head.style.cssText = `color: ${colors.heading}; font-size: ${sizes[`h${level}Pt`]}pt`;
        return;
      }
      case "paragraph": write(add(to, "p"), one.content).style.textAlign = one.align ?? ""; return;
      case "list": {
        const list = add(to, one.ordered ? "ol" : "ul");
        if (one.start !== undefined && one.ordered) (list as HTMLOListElement).start = one.start;
        for (const { content, ticked, blocks: inner = [] } of one.items) {
          const item = add(list, "li");
          if (ticked !== undefined) { item.dataset.task = ""; item.append(ticked ? "☒ " : "☐ "); }
          write(item, content);
          all(item, inner);
        }
        return;
      }
      case "table": {
        const table = add(to, "table");
        table.style.fontSize = `${sizes.tablePt}pt`;
        row(table, "th", one.head, one.align);
        for (const cells of one.rows) row(table, "td", cells, one.align);
        if (one.caption) write(add(to, "p"), one.caption);
        return;
      }
      case "quote": all(add(to, "blockquote"), one.blocks); return;
      case "callout": {
        const box = add(to, "div");
        box.dataset.box = "";
        box.style.background = colors.subtleBg;
        write(add(add(box, "p"), "b"), one.title ?? one.kind);
        all(box, one.blocks);
        return;
      }
      case "code": add(to, "pre", one.code).style.cssText = `background: ${colors.codeBg}; color: ${colors.codeText}; font: ${sizes.codePt}pt "${fonts.mono.primary}", monospace`; return;
      case "math": add(to, "div").append(formula(one.latex, true)); return;
      case "picture": {
        const draw = later.get(one.data);
        if (draw) { drawLater(add(to, "div"), draw); return; }
        const line = add(to, "p");
        line.style.textAlign = one.align ?? "center";
        picture(line, one.data, one.says, one.widthPx);
        if (one.caption) write(add(to, "p"), one.caption).style.textAlign = "center";
        return;
      }
      case "numbers": for (const { label, value } of one.items) add(to, "p", `${label}: ${value}`); return;
      case "state": add(to, "p", `${one.label}: ${one.value}`); return;
      case "group": all(to, one.blocks); return;
      default: add(to, "hr");
    }
  };
  const sheet = add(place, "div");
  sheet.classList.add("orbit-export-sheet");
  sheet.style.cssText = `color: ${colors.text}; font: ${sizes.bodyPt}pt/${spacing.lineHeight} ${family(fonts)}`;
  all(sheet, blocks.slice(0, MOST));
  if (blocks.length > MOST) return false;
  footnotes.forEach(({ blocks }, index) => {
    const note = add(sheet, "div");
    note.style.fontSize = `${sizes.footnotePt}pt`;
    add(note, "sup", String(index + 1));
    all(note, blocks);
  });
  return true;
}
