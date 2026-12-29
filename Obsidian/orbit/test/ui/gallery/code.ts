/** The end of a call or literal that opens at `from`. */
function endOf(text: string, from: number): number {
  let depth = 0, quote = "";
  for (let at = from; at < text.length; at += 1) {
    const sign = text[at]!;
    if (quote) { if (sign === "\\") at += 1; else if (sign === quote) quote = ""; continue; }
    if ("\"'`".includes(sign)) quote = sign;
    else if ("([{".includes(sign)) depth += 1;
    else if (")]}".includes(sign) && --depth === 0) return at + 1;
  }
  return text.length;
}

/** What a session writes to get this: the components of an example, without the box that only lines them up here. */
export function codeOf(draw: (...given: never[]) => unknown): string {
  const text = draw.toString().replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " "), found: string[] = [];
  const call = /createElement\((?=[A-Z])|\b(?:sentence|list|columns|table|treeTable|openDialog)\(/g;
  for (let match = call.exec(text); match; match = call.exec(text)) {
    const end = endOf(text, match.index + match[0].length - 1);
    found.push(text.slice(match.index, end));
    call.lastIndex = end;
  }
  return found.map(one => one.replaceAll("createElement(", "h(").replace(/\bkey: \w+, /g, "").replace(/ (?=,)|,(?= \})/g, "").replace(/onPress: nothing/g, "onPress")).join("\n") || text.replace(/^\(.*?\) => /, "");
}
