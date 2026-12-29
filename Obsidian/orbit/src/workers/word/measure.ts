

export function visualWidth(text: string, unit: "columns" | "em"): number {
  let width = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      (cp >= 0x2e80 && cp <= 0x9fff) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x20000 && cp <= 0x2fa1f)
    ) {
      width += unit === "columns" ? 2 : 1;
    } else if (unit === "columns") {
      width += 1;
    } else if (ch === " ") {
      width += 0.26;
    } else if (ch >= "A" && ch <= "Z") {
      width += 0.62;
    } else if (ch >= "0" && ch <= "9") {
      width += 0.52;
    } else {
      width += 0.46;
    }
  }
  return width;
}
