import { addresses, CJK, hides, Kind, kindOf, mayHaveAddress } from "./words.ts";

const generic = new Set((
  "the and for are but not you your yours all any can could had has have having her hers his its our ours out she " +
  "him they them their theirs there here this that these those then than with without within from into onto over " +
  "under about above after again against also because been before being below between both did does doing done down " +
  "during each few further how just more most much must nor now off once only other others same should some such " +
  "too very was were what when where which while who whom whose why will would yes yet via etc may might shall use " +
  "used using get gets got let make makes made need needs see set way well back even still many every per upon say " +
  "says said like one two new true false null none don't can't won't isn't aren't doesn't didn't it's i'm that's " +
  "there's let's you're we're they're i've we've http https www com html png jpg jpeg gif svg pdf " +
  "我们 你们 他们 她们 它们 咱们 大家 自己 这个 那个 这些 那些 这样 那样 这种 那种 这里 那里 这是 那是 什么 " +
  "怎么 怎样 为什么 如何 哪些 哪个 因为 所以 但是 可是 而且 并且 或者 还是 如果 虽然 然后 然而 不过 只是 就是 " +
  "不是 没有 已经 可以 可能 应该 需要 能够 不会 不能 是否 以及 以后 之后 以前 之前 现在 目前 当前 同时 其中 其他 " +
  "其它 以下 以上 一个 一些 一下 一起 一直 一样 一般 一定 每个 所有 时候 的话 来说 对于 关于 通过 进行 比如 例如 " +
  "包括 还有 而是 并不 非常 比较 主要 这么 那么 多少 有些 有的 还要 就要 即可 以便 为了 由于 此外 另外 这次 本次 " +
  "内容 问题 使用 具体 不同 结果 时间 方式 方法 情况 部分 方面 东西 事情 地方 原因 作为 成为 认为 觉得 知道 看到 " +
  "出现 发现 提供 直接 相关 对应 根据 按照 只有 只要 只能 不要 不用 不再 仍然 依然 更多 很多 许多 各种 各个 任何 " +
  "某个 某些 多个 几个 两个 三个 第一 第二 第三 首先 其次 最后 最终 之间 之中 之一 之外 以内 以外 左右 上面 下面 " +
  "里面 前面 后面 一次 一种 一条 一天 每天 每次 今天 昨天 明天 当天 是的 好的 一点 有点 之类 等等 即使 除了 除非 " +
  "否则 不仅 甚至 尤其 特别 确实 其实 大概 基本 完全 全部 整个 本身 各自 这时 那时 此时 当时 随后 接着 同样 于是 " +
  "因此 从而 总之 至于 无论 不管 尽管 既然 无法 不到 不了 得到 带来 形成 产生 保持 变成 属于 存在 包含 具有 采用 " +
  "利用 用于 用来 有关 来自 达到 超过 更好 更高 重要 必须 必要 容易 简单 明确 清楚 而不是 的时候 有没有 是不是 也是 " +
  "都是 才能 就会 会在 可以在 不同的 感觉 希望 想要 一句 一套 写的 说的 做的 来看 而言 看看 一边 这边 那边 起来 下来 出来 " +
  "something anything everything nothing someone anyone thing things really already always never often however " +
  "therefore although though since until unless whether either neither another first second last next itself " +
  "themselves yourself myself ourselves cannot able want wants"
).split(" "));

const code = /(`+)[^`\n]*?\1|\$\$[\s\S]*?\$\$|(?<!\\)\$(?!\s)(?:[^$\n]*[^\s$\\]|[^\s$\\])\$(?!\d)/g;
const fenced = /(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?)?(?:\n[ \t]*\2[`~]*[ \t]*(?=\n|$)|$)/g;
const handles = /(^|[^\p{L}\p{N}_@/\\.+-])@(?:\{[^{}\r\n]*\}|[\p{L}\p{N}_-]+)/gu, callouts = /\[![^\]\n]*\][+-]?/g, ids = /(^|\s)\^[A-Za-z0-9-]+(?=\s|$)/g;
const version = /^v?\d[\d._]*$/, runs = new RegExp(`[${CJK}]+|[\\p{L}\\p{N}\\p{M}_'’\\-]+`, "gu");

const kept = new Map<string, boolean>();
/** A word that can say what somebody writes about: no number, no version, no hash, nothing that fits any subject. */
export function tells(word: string): boolean {
  if (generic.has(word)) return false;
  const seen = kept.get(word);
  if (seen !== undefined) return seen;
  const letters = Array.from(word), kinds = letters.map(one => kindOf(one.codePointAt(0)!)), digits = letters.filter(one => one >= "0" && one <= "9").length;
  const isPlain = kinds.every(kind => kind & Kind.digit) || version.test(word) || (letters.length >= 7 && digits > 0 && /^[0-9a-f]+$/.test(word)) || (digits > 0 && (word.includes("_") || digits * 2 >= letters.length));
  const fits = letters.length <= 32 && !isPlain && (kinds.some(kind => kind & Kind.single) ? letters.length > 1 : letters.length >= 3 && kinds.some(kind => kind & Kind.letter));
  if (kept.size >= 16_384) kept.clear();
  kept.set(word, fits);
  return fits;
}

function prose(text: string): string {
  const { comments, embeds, wikilinks, links, tags, leaf } = hides;
  let rest = text.replace(fenced, "$1").replace(code, " ").replace(comments, " ");
  if (mayHaveAddress(rest)) rest = rest.replace(addresses, " ");
  return rest.replace(embeds, " ").replace(wikilinks, (_, target: string, alias?: string) => ` ${alias ?? leaf(target)} `).replace(callouts, " ").replace(links, " $1 ").replace(handles, "$1 ").replace(tags, " ").replace(ids, "$1");
}

let segmenter: Intl.Segmenter | null | undefined;
/** The words of a text that tell what it is about. Chinese is cut into words by the system; without that, a run of characters counts as one. */
export function termsIn(text: string): Set<string> {
  segmenter ??= typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "word" }) : null;
  const clean = prose(text), found = new Set<string>();
  const words = segmenter ? Array.from(segmenter.segment(clean)).filter(one => one.isWordLike).map(one => one.segment) : Array.from(clean.matchAll(runs), one => one[0].replace(/^['’_-]+|['’_-]+$/g, ""));
  for (const word of words) { const term = word.toLowerCase(); if (tells(term)) found.add(term); }
  return found;
}
/** Those of a title. A note without a name of its own has none. */
export const termsOfTitle = (title: string): Set<string> => termsIn(title.trim().replace(/^(?:untitled|未命名|无标题|無標題)(?=[\s_-]|\d*$)[\s_-]*\d*$/iu, ""));

/** A word of a day with the notes in which it was written. `titled`: the title of one of them holds it. */
export interface DayTerm { readonly word: string; readonly notes: readonly string[]; readonly titled: boolean }
const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** The words of one day: those of most notes first, then those that stand in a title. */
export function termsOfDay(notes: Iterable<{ readonly note: string; readonly title: string; readonly terms: ReadonlySet<string> }>, most: number): readonly DayTerm[] {
  const all = new Map<string, { notes: Set<string>; titled: boolean }>();
  for (const { note, title, terms } of notes) {
    const titled = termsOfTitle(title);
    for (const word of new Set([...terms, ...titled])) {
      const one = all.get(word) ?? { notes: new Set(), titled: false };
      all.set(word, one);
      one.notes.add(note);
      one.titled ||= titled.has(word);
    }
  }
  return [...all].map(([word, { notes, titled }]) => ({ word, notes: [...notes], titled }))
    .sort((a, b) => b.notes.length - a.notes.length || Number(b.titled) - Number(a.titled) || order(a.word, b.word)).slice(0, most);
}

/** A word in fewer notes is what those notes are about, not what somebody works on. */
export const FEWEST = 3;
/** What a period was about. A word counts once for each note, on however many days it was written there. */
export function keywords(days: Iterable<readonly DayTerm[]>, { most, without, titled = false }: { readonly most: number; readonly without?: ReadonlySet<string>; readonly titled?: boolean }): readonly { readonly word: string; readonly notes: number }[] {
  const all = new Map<string, { notes: Set<string>; titled: boolean }>();
  for (const day of days) for (const one of day) {
    if (without?.has(one.word)) continue;
    const sum = all.get(one.word) ?? { notes: new Set(), titled: false };
    all.set(one.word, sum);
    for (const note of one.notes) sum.notes.add(note);
    sum.titled ||= one.titled;
  }
  return [...all].filter(([, one]) => one.notes.size >= FEWEST || (titled && one.titled)).map(([word, one]) => ({ word, notes: one.notes.size }))
    .sort((a, b) => b.notes - a.notes || order(a.word, b.word)).slice(0, most);
}
