import type { Token } from './layout.ts';

// CommonMark cannot close ** after punctuation when a word immediately follows.
// Translated labels commonly lose that separating space, or gain a space just
// before the closer. Recover only short, complete CJK colon labels in plain
// text leaves. This is deliberately not a general emphasis/Markdown parser.
const LABEL = /(?<![\\*\/=?&])\*\*([\p{L}][\p{L}\p{N}\p{M} ()（）·、，,.\/+-]{0,78}[:：][ \t]{0,3})\*\*(?=[ \t]*[\p{L}\p{N}])/gu;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const MAX_TEXT = 65_536;
const MAX_LABELS = 64;

/** Temporary display tokens only; never alter the native lexer cache or source. */
export function recoverCjkLabels(token: Token): Token[] {
  if (token.type !== 'text' || token.tokens?.length || token.escaped ||
      typeof token.text !== 'string' || token.raw !== token.text ||
      token.text.length > MAX_TEXT || !token.text.includes('**')) return [token];
  const source = token.text;
  // Autolink labels are also text leaves. Do not hide literal URL characters.
  if (source.includes('://') || /www\./i.test(source)) return [token];
  const result: Token[] = [];
  let offset = 0;
  let labels = 0;
  const literal = (text: string): Token => ({ ...token, raw: text, text });
  for (const match of source.matchAll(LABEL)) {
    const label = match[1];
    if (!CJK.test(label)) continue;
    if (match.index > offset) result.push(literal(source.slice(offset, match.index)));
    result.push({ type: 'strong', raw: match[0], text: label, tokens: [literal(label)] });
    offset = match.index + match[0].length;
    if (++labels === MAX_LABELS) break;
  }
  if (!labels) return [token];
  if (offset < source.length) result.push(literal(source.slice(offset)));
  return result;
}
