import { Refusal } from "../../../kernel/index.ts";
import { asWritten, type Words } from "../../../ui/index.ts";
import { ExportRefusalError } from "../run.ts";

/** What the print window, the file dialogs and the engine say, by their English words. */
const CATALOG: Readonly<Record<string, string>> = Object.freeze({
  "{n} notes": "{n} 篇笔记",
  "Properties": "属性",
  "There are no notes to export.": "没有可导出的笔记。",
  "The print window could not be opened.": "无法打开打印窗口。",
  "Printing took too long.": "打印用时过长。",
  "The PDF file was not written.": "PDF 文件没有写入。",
  "The PDF file was not written. Check that the page range fits the document.": "PDF 文件没有写入。请检查页码范围是否在文档之内。",
  "The page range does not fit this document.": "页码范围不在这份文档之内。",
  "The save dialog is not available.": "无法打开保存弹窗。",
  "The folder dialog is not available.": "无法打开文件夹弹窗。",
});

export type TranslateFn = (key: string, values?: Record<string, string | number>) => string;

export function createTranslator(language: () => "zh" | "en"): TranslateFn {
  return (key, values = {}) => (language() === "zh" ? CATALOG[key] ?? key : key).replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match));
}

/** An error as a person reads it. */
export function inWords(error: unknown): Words {
  if (error instanceof ExportRefusalError) return [error.bilingual.zh, error.bilingual.en];
  if (error instanceof Refusal) return [error.says.zh, error.says.en];
  const said = error instanceof Error ? error.message : String(error);
  return Object.hasOwn(CATALOG, said) ? [CATALOG[said]!, said] : asWritten(said);
}
