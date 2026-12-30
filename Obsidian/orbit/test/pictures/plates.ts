/** Every plate is equally wide. A plate says which windows stand beside or above each other and how wide each is; the height comes from the picture of the window, because a dialog is as high as its words in that language. Nothing is scaled or cropped afterwards. */
export const WIDTH = 1200, HIGHEST = 1300, EDGE = 20, GAP = 20, INNER = WIDTH - 2 * EDGE;

/** `height`: what the scene aims at, where it doesn't take the height from the picture. */
export interface Pane { readonly name: string; readonly width: number; readonly height?: number }
export interface Row { readonly beside: readonly Part[] }
export interface Stack { readonly above: readonly Part[] }
export type Part = Pane | Row | Stack;
export interface Placed extends Pane { readonly x: number; readonly y: number; readonly height: number }

const pane = (name: string, width: number, height?: number): Pane => ({ name, width, ...height !== undefined && { height } });
const beside = (...parts: readonly Part[]): Row => ({ beside: parts });
const above = (...parts: readonly Part[]): Stack => ({ above: parts });

export const plates = {
  overview: beside(pane("note", 690), above(pane("tasks", 450), pane("comment", 450))),
  tasks: above(pane("columns", INNER), beside(pane("task", 340), pane("graph", 800))),
  writing: pane("note", INNER),
  discuss: beside(pane("note", 740), pane("decision", 400)),
  "board-layouts": above(beside(pane("today", 570), pane("list", 570)), pane("table", INNER)),
  "decide-review": beside(pane("decision", 570), pane("compare", 570)),
  "calendar-project": above(pane("month", INNER), beside(pane("project", 570), pane("statistics", 570))),
  "inbox-messages": above(beside(pane("inbox", 380), pane("board", 760)), pane("mention", INNER)),
  sync: beside(above(pane("page", 570), pane("conflict", 570)), pane("history", 570)),
  "people-access": beside(above(pane("members", 720), pane("groups", 720)), above(pane("rules", 420), pane("methods", 420))),
  assistant: above(beside(pane("consent", 490, 400), pane("search", 650, 400)), beside(pane("chat", 670, 540), pane("memory", 470, 540))),
  everywhere: beside(above(pane("settings", 750, 340), pane("guide", 750, 340)), pane("phone", 390, 700)),
  blocks: above(beside(pane("form", 560, 420), pane("heatmap", 580, 420)), pane("mermaid", INNER, 260)),
  references: above(beside(pane("cards", 570, 420), pane("picker", 570, 420)), beside(pane("cite", 570, 380), pane("lint", 570, 380))),
  export: above(pane("pdf", INNER, 800), pane("md", INNER, 450)),
  "vault-care": above(beside(pane("trash", 570, 500), pane("transfer", 570, 470)), beside(pane("maintenance", 570, 500), pane("diagnostics", 570, 470))),
  "models-tools": beside(pane("accounts", 570, 980), above(pane("programs", 570, 360), pane("logs", 570, 600))),
  layout: beside(pane("split", 360, 660), above(pane("saved", 780, 380), pane("looks", 780, 340))),
  "first-steps": beside(pane("guide", 460, 600), pane("progress", 680, 600)),
  "first-window": beside(pane("computer", 750, 640), pane("phone", 390, 640)),
} as const satisfies Readonly<Record<string, Part>>;
export type Plate = keyof typeof plates;

export const windowsOf = (part: Part): readonly Pane[] => "name" in part ? [part] : ("beside" in part ? part.beside : part.above).flatMap(windowsOf);

export function targetOf(plate: Plate, name: string): { readonly width: number; readonly height: number } {
  const found = windowsOf(plates[plate]).find(one => one.name === name);
  if (found?.height === undefined) throw new Error("no size to aim at for " + plate + "-" + name);
  return { width: found.width, height: found.height };
}

/** Outer edges align or the plate is refused: windows side by side are equally high, windows above each other equally wide. */
export function place(plate: Part, heightOf: (name: string) => number): { readonly height: number; readonly windows: readonly Placed[] } {
  const windows: Placed[] = [];
  const size = (part: Part): { readonly width: number; readonly height: number } => {
    if ("name" in part) return { width: part.width, height: heightOf(part.name) };
    const across = "beside" in part, all = (across ? part.beside : part.above).map(size), same = across ? "height" : "width", grows = across ? "width" : "height";
    if (new Set(all.map(one => one[same])).size !== 1) throw new Error(`${windowsOf(part).map(one => one.name).join(", ")} need one ${same}: ${all.map(one => one[same]).join(", ")}`);
    const total = all.reduce((sum, one) => sum + one[grows], GAP * (all.length - 1));
    return across ? { width: total, height: all[0]!.height } : { width: all[0]!.width, height: total };
  };
  const put = (part: Part, x: number, y: number): void => {
    if ("name" in part) return void windows.push({ ...part, ...size(part), x, y });
    for (const one of "beside" in part ? part.beside : part.above) {
      put(one, x, y);
      const { width, height } = size(one);
      if ("beside" in part) x += width + GAP; else y += height + GAP;
    }
  };
  const { width, height } = size(plate);
  if (width !== INNER) throw new Error(`a plate is ${INNER} px wide inside, this one ${width}`);
  const limit = plate === plates["calendar-project"] ? 1520 : HIGHEST;
  if (height + 2 * EDGE > limit) throw new Error(`a plate is at most ${limit} px high, this one ${height + 2 * EDGE}`);
  put(plate, EDGE, EDGE);
  return { height: height + 2 * EDGE, windows };
}
