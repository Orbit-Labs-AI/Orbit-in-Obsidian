export type WordStyle = {
  id: string;
  name: string;
  priority: number;
  type?: "paragraph" | "character" | "table";
  base?: string;
  next?: string;
  default?: boolean;
  quick?: boolean;
  hidden?: boolean;
  unhide?: boolean;
  paragraph?: string[];
  run?: string[];
  table?: string;
};

export const bold = "<w:b/><w:bCs/>";

export function value(key: string, val: string | number): string {
  return `<w:${key} w:val="${val}"/>`;
}

export function shade(fill: string): string {
  return `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>`;
}

export function border(side: string, size: number, color: string, space = 0): string {
  const line = size ? "single" : "none";
  return `<w:${side} w:val="${line}" w:sz="${size}" w:space="${space}" w:color="${color}"/>`;
}

const bases = { paragraph: "BodyNoIndent", character: "DefaultParagraphFont", table: "TableNormal" };

export function styleXml(style: WordStyle): string {
  const type = style.type ?? "paragraph";
  const flag = style.default ? ' w:default="1"' : "";
  return [
    `<w:style w:type="${type}" w:styleId="${style.id}"${flag}>`,
    value("name", style.name),
    style.default ? "" : value("basedOn", style.base ?? bases[type]),
    style.next ? value("next", style.next) : "",
    value("uiPriority", style.priority),
    style.quick ? "<w:qFormat/>" : "",
    style.hidden ? "<w:semiHidden/>" : "",
    style.unhide ? "<w:unhideWhenUsed/>" : "",
    style.paragraph ? `<w:pPr>${style.paragraph.join("")}</w:pPr>` : "",
    style.run ? `<w:rPr>${style.run.join("")}</w:rPr>` : "",
    style.table ?? "",
    "</w:style>",
  ].join("");
}
