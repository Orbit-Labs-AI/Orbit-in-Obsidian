import { bold, border, shade, type WordStyle } from "./style-xml.ts";

const sides = ["top", "left", "bottom", "right", "insideH", "insideV"] as const;
type Rule = readonly [weight: number, color: string];
type TableStyle = {
  id: string;
  name: string;
  priority: number;
  margins: [vertical: number, left: number, right?: number];
  borders: Partial<Record<typeof sides[number], Rule>>;
  fill?: string;
  rows?: string;
  banded?: boolean;
  hidden?: boolean;
};

function cellMargins(vertical: number, left: number, right = left): string {
  const width = (side: string, n: number) => `<w:${side} w:w="${n}" w:type="dxa"/>`;
  return [
    "<w:tblCellMar>", width("top", vertical), width("left", left),
    width("bottom", vertical), width("right", right), "</w:tblCellMar>",
  ].join("");
}

function rowStyle(type: "firstRow" | "lastRow" | "band2Horz", cell = ""): string {
  return [
    `<w:tblStylePr w:type="${type}">`,
    type === "firstRow" ? `<w:rPr>${bold}</w:rPr>` : "",
    cell ? `<w:tcPr>${cell}</w:tcPr>` : "",
    "</w:tblStylePr>",
  ].join("");
}

function tableStyle({ id, name, priority, margins, borders, fill, rows, hidden, banded }: TableStyle): WordStyle {
  const lines = sides.map(side => {
    const rule = borders[side];
    return rule ? border(side, ...rule) : border(side, 0, "auto");
  });
  const table = [
    "<w:tblPr>",
    banded ? '<w:tblStyleRowBandSize w:val="1"/>' : "",
    `<w:tblBorders>${lines.join("")}</w:tblBorders>`,
    fill ? shade(fill) : "",
    cellMargins(...margins),
    "</w:tblPr>",
    rows ?? "",
  ].join("");
  return { type: "table", id, name, priority, hidden: !!hidden, table };
}

export function tableStyles(colors: {
  text: string;
  border: string;
  accent: string;
  header: string;
  stripe: string;
  subtle: string;
  code: string;
}): WordStyle[] {
  const heavy: Rule = [12, colors.text];
  const thin: Rule = [4, colors.border];
  const frame: Rule = [6, colors.border];
  const grid = { top: thin, left: thin, bottom: thin, right: thin, insideH: thin, insideV: thin };
  const top = border("top", ...heavy);
  const bottom = border("bottom", ...heavy);
  const designs: TableStyle[] = [
    {
      id: "OrbitTableThreeLine", name: "Orbit Three-Line Table", priority: 40, margins: [90, 120],
      borders: { top: heavy, bottom: heavy },
      rows: rowStyle("firstRow", `<w:tcBorders>${top}${border("bottom", 6, colors.text)}</w:tcBorders>`)
        + rowStyle("lastRow", `<w:tcBorders>${bottom}</w:tcBorders>`),
    },
    {
      id: "OrbitTableGrid", name: "Orbit Grid Table", priority: 41, margins: [90, 120], banded: true,
      borders: { ...grid, top: frame, left: frame, bottom: frame, right: frame },
      rows: rowStyle("firstRow", shade(colors.header)) + rowStyle("band2Horz", shade(colors.stripe)),
    },
    {
      id: "OrbitTableMinimal", name: "Orbit Minimal Table", priority: 42, margins: [90, 120],
      borders: { top: [8, colors.border], bottom: [8, colors.border], insideH: thin },
      rows: rowStyle("firstRow"),
    },
    {
      id: "OrbitCodeBox", name: "Orbit Code Box", priority: 43, margins: [100, 160], fill: colors.code,
      borders: { top: thin, left: [12, colors.accent], bottom: thin, right: thin, insideH: thin },
    },
    {
      id: "OrbitCallout", name: "Orbit Callout", priority: 44, margins: [100, 180, 160], fill: colors.subtle,
      borders: { left: [24, colors.accent] },
    },
    {
      id: "OrbitQuote", name: "Orbit Quote", priority: 45, margins: [80, 180, 160], fill: colors.subtle,
      borders: { left: [18, colors.accent] },
    },
    {
      id: "OrbitNumbers", name: "Orbit Numbers", priority: 46, margins: [100, 100], fill: colors.subtle,
      borders: { ...grid, top: [12, colors.accent] },
    },
    {
      id: "OrbitEquationTable", name: "Orbit Equation Layout", priority: 99, margins: [40, 40],
      borders: {}, hidden: true,
    },
  ];
  return [
    {
      id: "TableNormal", name: "Normal Table", type: "table", priority: 99, default: true, hidden: true, unhide: true,
      table: `<w:tblPr><w:tblInd w:w="0" w:type="dxa"/>${cellMargins(80, 120)}</w:tblPr>`,
    },
    ...designs.map(tableStyle),
  ];
}
