export interface MatchRange {
  readonly start: number;
  readonly end: number;
}

export interface MatchEntry<T = unknown> {
  readonly id: string;
  readonly name: string;
  readonly altName?: string | undefined;
  readonly oldNames?: readonly string[] | undefined;
  readonly symptoms?: readonly string[] | undefined;
  readonly recentAt?: number | undefined;
  readonly boost?: number | undefined;
  readonly data?: T | undefined;
}

export interface MatchHit<T = unknown> {
  readonly id: string;
  readonly entry: MatchEntry<T>;
  readonly score: number;
  readonly reason: "name" | "reading" | "oldName" | "symptom";
  readonly field: "name" | "altName" | "oldName" | "symptom";
  readonly matchedText: string;
  readonly ranges: readonly MatchRange[];
}

export interface SearchOptions<T = unknown> {
  readonly limit?: number | undefined;
  readonly now?: number | undefined;
  readonly recentIds?: readonly string[] | undefined;
  readonly filter?: ((entry: MatchEntry<T>) => boolean) | undefined;
}

export interface MatchIndexLike<T = unknown> {
  search(query: string, options?: SearchOptions<T>): readonly MatchHit<T>[];
}

const HAN_PINYIN: Readonly<Record<string, string>> = {
  沈: "shen", 以: "yi", 宁: "ning", 林: "lin", 澈: "che", 周: "zhou", 牧: "mu", 远: "yuan", 陈: "chen", 明: "ming",
  许: "xu", 岚: "lan", 赵: "zhao", 禾: "he", 苏: "su", 安: "an", 张: "zhang", 王: "wang", 李: "li", 刘: "liu",
  黄: "huang", 杨: "yang", 吴: "wu", 陆: "lu", 高: "gao", 顾: "gu", 谢: "xie", 宋: "song", 程: "cheng", 曹: "cao",
  邓: "deng", 傅: "fu", 任: "ren", 务: "wu", 项: "xiang", 目: "mu", 候: "hou", 鸟: "niao", 手: "shou", 册: "ce",
  笔: "bi", 记: "ji", 评: "ping", 论: "lun", 决: "jue", 策: "ce", 同: "tong", 步: "bu", 设: "she", 置: "zhi",
  通: "tong", 知: "zhi", 团: "tuan", 队: "dui", 个: "ge", 人: "ren", 本: "ben", 机: "ji", 标: "biao", 签: "qian",
  审: "shen", 阅: "yue", 验: "yan", 收: "shou", 前: "qian", 归: "gui", 档: "dang", 导: "dao", 出: "chu", 搜: "sou",
  索: "suo", 附: "fu", 件: "jian", 权: "quan", 限: "xian", 密: "mi", 钥: "yao", 链: "lian", 接: "jie", 卡: "ka",
  片: "pian", 模: "mo", 块: "kuai", 保: "bao", 护: "hu", 区: "qu", 航: "hang", 拍: "pai", 底: "di", 图: "tu",
  迁: "qian", 移: "yi", 存: "cun", 储: "chu", 格: "ge", 式: "shi", 封: "feng", 面: "mian", 涨: "zhang", 潮: "chao",
  黑: "hei", 腹: "fu", 滨: "bin", 鹬: "yu", 群: "qun", 退: "tui", 脚: "jiao", 印: "yin", 观: "guan", 测: "ce",
  录: "lu", 统: "tong", 计: "ji", 报: "bao", 告: "gao", 整: "zheng", 理: "li", 草: "cao", 稿: "gao", 提: "ti",
  醒: "xing", 日: "ri", 期: "qi", 重: "chong", 复: "fu", 助: "zhu", 翻: "fan", 译: "yi", 校: "jiao", 对: "dui",
  研: "yan", 究: "jiu", 写: "xie", 作: "zuo", 检: "jian", 查: "cha", 休: "xiu", 假: "jia", 离: "li", 线: "xian",
  紧: "jin", 急: "ji", 要: "yao", 优: "you", 先: "xian",
};

export const foldQuery = (text: string): string => text.normalize("NFKC").toLowerCase().trim();

function pinyinForms(text: string): { readonly full: string; readonly initials: string } {
  let full = "", initials = "";
  for (const ch of text) {
    const py = HAN_PINYIN[ch];
    if (py) {
      full += py;
      initials += py[0]!;
    } else if (/[a-z0-9]/i.test(ch)) {
      const low = ch.toLowerCase();
      full += low;
      initials += low;
    }
  }
  return { full, initials };
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (i + 1 < la && j + 1 < lb && a[i] === b[j + 1] && a[i + 1] === b[j]) { i += 2; j += 2; continue; }
    if (la > lb) i += 1;
    else if (lb > la) j += 1;
    else { i += 1; j += 1; }
  }
  if (i < la || j < lb) edits += 1;
  return edits <= 1;
}

function scoreOne(raw: string, query: string): { readonly score: number; readonly reason: "name" | "reading"; readonly ranges: readonly MatchRange[] } | null {
  const folded = foldQuery(raw);
  if (!folded) return null;
  const idx = folded.indexOf(query);
  if (idx >= 0) {
    const score = folded === query ? 1000 : idx === 0 ? 880 : 760 - Math.min(idx, 60);
    return { score, reason: "name", ranges: [{ start: idx, end: idx + query.length }] };
  }
  const tokens = query.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every(tok => folded.includes(tok))) {
    const ranges = tokens.map(tok => { const at = folded.indexOf(tok); return { start: at, end: at + tok.length }; });
    return { score: 720, reason: "name", ranges };
  }
  if (/^[a-z0-9]+$/.test(query)) {
    const { full, initials } = pinyinForms(raw);
    if (full && full.startsWith(query)) return { score: 820, reason: "reading", ranges: [] };
    if (initials && initials.startsWith(query)) return { score: 800, reason: "reading", ranges: [] };
    if (full && full.includes(query)) return { score: 700, reason: "reading", ranges: [] };
    if (initials && initials.includes(query)) return { score: 680, reason: "reading", ranges: [] };
  }
  if (query.length >= 3) {
    const words = folded.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    for (const word of words) {
      if (word.length >= 3 && editDistanceAtMostOne(word, query)) return { score: 610, reason: "name", ranges: [] };
      if (word.length > query.length && editDistanceAtMostOne(word.slice(0, query.length), query)) return { score: 580, reason: "name", ranges: [] };
    }
    let qi = 0;
    const ranges: MatchRange[] = [];
    for (let i = 0; i < folded.length && qi < query.length; i += 1) {
      if (folded[i] === query[qi]) { ranges.push({ start: i, end: i + 1 }); qi += 1; }
    }
    if (qi === query.length) return { score: 520 - Math.min(folded.length - query.length, 80), reason: "name", ranges };
  }
  return null;
}

export function createMatcher<T>(entries: readonly MatchEntry<T>[]): MatchIndexLike<T> {
  return {
    search(rawQuery: string, options: SearchOptions<T> = {}): readonly MatchHit<T>[] {
      const limit = options.limit ?? 150;
      const query = foldQuery(rawQuery);
      const recent = new Map<string, number>();
      if (options.recentIds) options.recentIds.forEach((id, i) => { if (!recent.has(id)) recent.set(id, i); });
      const hits: MatchHit<T>[] = [];
      for (const entry of entries) {
        if (options.filter && !options.filter(entry)) continue;
        const recentRank = recent.get(entry.id);
        const bonus = (recentRank !== undefined ? 40 - recentRank * 6 : 0) + (entry.boost ?? 0);
        if (!query) {
          hits.push({ id: entry.id, entry, score: bonus, reason: "name", field: "name", matchedText: entry.name, ranges: [] });
          continue;
        }
        let best: { score: number; reason: MatchHit<T>["reason"]; field: MatchHit<T>["field"]; text: string; ranges: readonly MatchRange[] } | null = null;
        const consider = (text: string, field: MatchHit<T>["field"], penalty: number) => {
          const hit = scoreOne(text, query);
          if (!hit) return;
          const sc = hit.score - penalty;
          if (!best || sc > best.score) best = { score: sc, reason: field === "oldName" ? "oldName" : field === "symptom" ? "symptom" : hit.reason, field, text, ranges: hit.ranges };
        };
        consider(entry.name, "name", 0);
        if (entry.altName) consider(entry.altName, "altName", 15);
        if (entry.oldNames) for (const old of entry.oldNames) consider(old, "oldName", 40);
        if (entry.symptoms) for (const sym of entry.symptoms) consider(sym, "symptom", 30);
        if (best) {
          const win = best as { score: number; reason: MatchHit<T>["reason"]; field: MatchHit<T>["field"]; text: string; ranges: readonly MatchRange[] };
          hits.push({ id: entry.id, entry, score: win.score + bonus, reason: win.reason, field: win.field, matchedText: win.text, ranges: win.ranges });
        }
      }
      hits.sort((a, b) => b.score - a.score);
      return hits.slice(0, limit);
    },
  };
}
