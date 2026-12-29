export type ExportOmissionKind =
  | "properties"
  | "comment"
  | "html-comment"
  | "block-id"
  | "orbit-mark"
  | "vault-link"
  | "embed-missing"
  | "embed-cycle"
  | "embed-depth"
  | "picture-missing"
  | "diagram-fallback"
  | "orbit-block-fallback"
  | "footnote-unused"
  | "html-omitted";

export interface ExportOmission {
  readonly kind: ExportOmissionKind;
  readonly count: number;
  readonly message: { readonly zh: string; readonly en: string };
  readonly samples: readonly string[];
}


type OmissionEntry = {
  count: number;
  samples: string[];
};


export function describeOmission(kind: ExportOmissionKind, count: number, samples: readonly string[]): ExportOmission {
  return { kind, count, samples, message: omissionMessage(kind, count, samples) };
}

function omissionMessage(kind: ExportOmissionKind, count: number, samples: readonly string[]): { zh: string; en: string } {
  const sampleTail = samples.length > 0 ? "：" + samples.join("、") : "";
  const sampleTailEn = samples.length > 0 ? ": " + samples.join(", ") : "";
  switch (kind) {
    case "properties":
      return {
        zh: `已移除笔记属性（${count} 项）`,
        en: `Note properties omitted (${count} ${count === 1 ? "field" : "fields"})`,
      };
    case "comment":
      return {
        zh: `已移除笔记注释（${count} 处）`,
        en: `Obsidian comments omitted (${count})`,
      };
    case "html-comment":
      return {
        zh: `已移除 HTML 注释（${count} 处）`,
        en: `HTML comments omitted (${count})`,
      };
    case "block-id":
      return {
        zh: `已移除块引用标记 ^id（${count} 处）`,
        en: `Block IDs (^id) omitted (${count})`,
      };
    case "orbit-mark":
      return {
        zh: `已移除 Orbit 内部隐藏标记（${count} 处）`,
        en: `Hidden Orbit marks omitted (${count})`,
      };
    case "vault-link":
      return {
        zh: `已将指向库内其他笔记的链接转为纯文字（${count} 处）`,
        en: `Links to other notes converted to plain text (${count})`,
      };
    case "embed-missing":
      return {
        zh: `未能找到嵌入的笔记或片段（${count} 处）${sampleTail}`,
        en: `Embedded notes or sections could not be found (${count})${sampleTailEn}`,
      };
    case "embed-cycle":
      return {
        zh: `已跳过循环嵌入的笔记（${count} 处）${sampleTail}`,
        en: `Circular note embeds skipped (${count})${sampleTailEn}`,
      };
    case "embed-depth":
      return {
        zh: `已跳过超出嵌套层数限制的嵌入（${count} 处）${sampleTail}`,
        en: `Nested embeds beyond depth limit skipped (${count})${sampleTailEn}`,
      };
    case "picture-missing":
      return {
        zh: `未能读取图片（${count} 张）${sampleTail}`,
        en: `Images could not be loaded (${count})${sampleTailEn}`,
      };
    case "diagram-fallback":
      return {
        zh: `无法绘制示意图，已保留源码（${count} 处）`,
        en: `Diagrams that could not be rendered were kept as source code (${count})`,
      };
    case "orbit-block-fallback":
      return {
        zh: `交互式 Orbit 块无法转为静态内容，已省略（${count} 处）${sampleTail}`,
        en: `Interactive Orbit blocks could not be rendered as static content and were omitted (${count})${sampleTailEn}`,
      };
    case "footnote-unused":
      return {
        zh: `没有正文引用的脚注未写入（${count} 条）${sampleTail}`,
        en: `Footnotes that nothing refers to were left out (${count})${sampleTailEn}`,
      };
    case "html-omitted":
      return {
        zh: `已省略原始 HTML 片段（${count} 处）${sampleTail}`,
        en: `Raw HTML fragments omitted (${count})${sampleTailEn}`,
      };
  }
}

export class OmissionLog {
  private readonly map = new Map<ExportOmissionKind, OmissionEntry>();

  add(kind: ExportOmissionKind, amount = 1, sample?: string): void {
    if (amount <= 0) return;
    let entry = this.map.get(kind);
    if (!entry) {
      entry = { count: 0, samples: [] };
      this.map.set(kind, entry);
    }
    entry.count += amount;
    if (sample) {
      const cleaned = sample.trim().slice(0, 80);
      if (cleaned && entry.samples.length < 5 && !entry.samples.includes(cleaned)) {
        entry.samples.push(cleaned);
      }
    }
  }

  list(): readonly ExportOmission[] {
    return Array.from(this.map, ([kind, entry]) => describeOmission(kind, entry.count, entry.samples));
  }
}
