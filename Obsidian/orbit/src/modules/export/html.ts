export interface HtmlTag {
  readonly kind: "tag";
  readonly from: number;
  readonly to: number;
  readonly name: string;
  readonly closing: boolean;
  readonly attributes: ReadonlyMap<string, string>;
}

export interface HtmlComment {
  readonly kind: "html-comment";
  readonly from: number;
  readonly to: number;
}

export type HtmlPiece = HtmlTag | HtmlComment;

export type HtmlMark = "underline" | "sup" | "sub" | "highlight" | "bold" | "italic" | "struck" | "code";

const names = (list: string): readonly string[] => list.split(" ");

const NAMED_CHARACTERS: ReadonlyMap<string, string> = new Map([
  ...names(
    "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml",
  ).map((name, index) => [name, String.fromCharCode(160 + index)] as const),
  ...names(
    "Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho - Sigma Tau Upsilon Phi Chi Psi Omega",
  ).map((name, index) => [name, String.fromCharCode(913 + index)] as const),
  ...names(
    "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega",
  ).map((name, index) => [name, String.fromCharCode(945 + index)] as const),
  ...names(
    "amp:& lt:< gt:> quot:\" apos:' ensp:\u2002 emsp:\u2003 thinsp:\u2009 zwnj:\u200c zwj:\u200d lrm:\u200e rlm:\u200f "
    + "ndash:– mdash:— lsquo:‘ rsquo:’ sbquo:‚ ldquo:“ rdquo:” bdquo:„ dagger:† Dagger:‡ bull:• hellip:… permil:‰ prime:′ Prime:″ "
    + "lsaquo:‹ rsaquo:› oline:‾ frasl:⁄ euro:€ image:ℑ weierp:℘ real:ℜ trade:™ alefsym:ℵ OElig:Œ oelig:œ Scaron:Š scaron:š Yuml:Ÿ "
    + "fnof:ƒ circ:ˆ tilde:˜ larr:← uarr:↑ rarr:→ darr:↓ harr:↔ crarr:↵ lArr:⇐ uArr:⇑ rArr:⇒ dArr:⇓ hArr:⇔ forall:∀ part:∂ exist:∃ "
    + "empty:∅ nabla:∇ isin:∈ notin:∉ ni:∋ prod:∏ sum:∑ minus:− lowast:∗ radic:√ prop:∝ infin:∞ ang:∠ and:∧ or:∨ cap:∩ cup:∪ int:∫ "
    + "there4:∴ sim:∼ cong:≅ asymp:≈ ne:≠ equiv:≡ le:≤ ge:≥ sub:⊂ sup:⊃ nsub:⊄ sube:⊆ supe:⊇ oplus:⊕ otimes:⊗ perp:⊥ sdot:⋅ "
    + "lceil:⌈ rceil:⌉ lfloor:⌊ rfloor:⌋ lang:⟨ rang:⟩ loz:◊ spades:♠ clubs:♣ hearts:♥ diams:♦ check:✓ cross:✗ star:☆ starf:★",
  ).map(pair => [pair.slice(0, pair.indexOf(":")), pair.slice(pair.indexOf(":") + 1)] as const),
]);

const ENTITY = "&(?:#\\d{1,7}|#[xX][\\da-fA-F]{1,6}|[a-zA-Z][a-zA-Z\\d]*);";
const ENTITY_RE = new RegExp(ENTITY, "g");
export const TEXT_PART_RE = new RegExp(
  "\\\\?\\r\\n?|\\\\?\\n|\\\\([!-/:-@[-`{-~])|" + ENTITY,
  "g",
);

function entity(source: string): string {
  if (source[1] !== "#") return NAMED_CHARACTERS.get(source.slice(1, -1)) ?? source;
  const hex = source[2] === "x" || source[2] === "X";
  const code = Number.parseInt(source.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
  return code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? "\ufffd" : String.fromCodePoint(code);
}

export function decodeEntities(text: string): string {
  return text.replace(ENTITY_RE, entity);
}

const MARKS: ReadonlyMap<string, HtmlMark> = new Map<string, HtmlMark>([
  ["u", "underline"], ["ins", "underline"], ["sup", "sup"], ["sub", "sub"], ["mark", "highlight"],
  ["b", "bold"], ["strong", "bold"], ["i", "italic"], ["em", "italic"],
  ["del", "struck"], ["s", "struck"], ["strike", "struck"],
  ["code", "code"], ["kbd", "code"], ["samp", "code"], ["tt", "code"],
]);

const LINES: ReadonlySet<string> = new Set(names(
  "address article aside blockquote body caption center dd details dialog div dl dt fieldset figcaption figure footer form "
  + "h1 h2 h3 h4 h5 h6 header hgroup html legend li main menu nav ol p pre section summary table tbody tfoot thead tr ul",
));

const PLAIN: ReadonlySet<string> = new Set(names(
  "a abbr acronym bdi bdo big br cite col colgroup data dfn font head hr img label link meta nobr output picture q rp rt ruby "
  + "small source span td th time title track var wbr",
));

export const htmlMark = (name: string): HtmlMark | undefined => MARKS.get(name);
export const startsLine = (name: string): boolean => LINES.has(name);
export const dropsContent = (name: string): boolean => name === "script" || name === "style";
export const losesNothing = (name: string): boolean => MARKS.has(name) || LINES.has(name) || PLAIN.has(name);

const ATTRIBUTE = "[a-zA-Z_:@][\\w.:@-]*(?:\\s*=\\s*(?:\"[^\"]*\"|'[^']*'|[^\\s\"'=<>`]+))?";
const TAG = "<(/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\\s+" + ATTRIBUTE + ")*)\\s*/?>";

function readAttributes(source: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const [, name = "", quoted, single, bare] of source.matchAll(/([a-zA-Z_:@][\w.:@-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const key = name.toLowerCase();
    if (!found.has(key)) found.set(key, decodeEntities(quoted ?? single ?? bare ?? ""));
  }
  return found;
}

export function scanHtml(text: string, inside: "line" | "block"): HtmlPiece[] {
  const comment = inside === "line" ? "<!--[^]*?-->" : "<!--[^]*?(?:-->|$)|<[!?][^>]*>";
  const scanner = new RegExp((inside === "line" ? "\\\\[^]|" : "") + comment + "|" + TAG, "g");
  const pieces: HtmlPiece[] = [];
  for (const match of text.matchAll(scanner)) {
    const from = match.index;
    const to = from + match[0].length;
    const name = match[2]?.toLowerCase();
    if (name) {
      pieces.push({ kind: "tag", from, to, name, closing: match[1] === "/", attributes: readAttributes(match[3] ?? "") });
    } else if (match[0].startsWith("<")) {
      pieces.push({ kind: "html-comment", from, to });
    }
  }
  return pieces;
}

export function closingTag(pieces: readonly HtmlPiece[], index: number): HtmlTag | null {
  const opened = pieces[index];
  if (opened?.kind !== "tag" || opened.closing) return null;
  for (let i = index + 1; i < pieces.length; i++) {
    const piece = pieces[i]!;
    if (piece.kind === "tag" && piece.closing && piece.name === opened.name) return piece;
  }
  return null;
}
