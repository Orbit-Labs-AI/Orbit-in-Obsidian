import { leftOut, type Answer, type searchStatus } from "../../../contracts/search.ts";
import type { Of } from "../../../kernel/index.ts";
import { asWritten, Button, counted, fill, FootLine, h, pair, popover, sentence, UnfoldingAction, type Exit, type Host, type Words } from "../../../ui/index.ts";
import { COMPUTER_BYTES, MOBILE_BYTES, OCR_FORMATS, OCR_PAGE_LIMIT } from "../files.ts";

export type Meaning = NonNullable<Of<typeof searchStatus.output>["meaning"]>;
type Form = Host["hands"]["value"]["form"];
export type Status = { readonly form: Form; readonly platform?: Host["platform"]; readonly meaning: Meaning | null | undefined };

export const nothing = (answer: Answer): Words => answer.complete
  ? ["没有找到匹配的内容", "No matches"]
  : ["暂时没有找到匹配的内容", "No matches yet"];

const privateItems: Words = ["没有查找私密条目（任务、评论、项目和决策）", "Private items (tasks, comments, projects and decisions) were not searched"];

function omittedSubject({ why, count, what }: Answer["left"][number]) {
  if (count == null) return what;
  if (what === "picture") return counted(count, "张图片", "picture", "pictures");
  if (what) {
    const format = what.toUpperCase();
    return counted(count, `个 ${format} 文件`, `${format} file`, `${format} files`);
  }
  return why === "names-only" || why === "inside-on-computer"
    ? counted(count, "个附件", "attachment", "attachments")
    : counted(count, "篇笔记", "note", "notes");
}

export function coverage({ looked, left }: Answer): Words {
  const read = fill(["已查找 {notes}/{of} 篇笔记", looked.of === 1 ? "Searched {notes} of 1 note" : "Searched {notes} of {of} notes"], looked);
  const omitted = left.map(one => {
    const subject = omittedSubject(one);
    const reason = one.why === "private" ? privateItems : pair(leftOut[one.why]);
    return subject ? fill(["{subject}：{why}", "{subject}: {why}"], { subject, why: reason }) : reason;
  });
  const line = (at: 0 | 1) => [read, ...omitted].map(one => one[at]).join(" · ");
  return [line(0), line(1)];
}

export const exitLabel: Words = ["用 Obsidian 搜索", "Search in Obsidian"];

export function meaningLabel(form: Form, meaning: Meaning | null): Words {
  if (form !== "computer") return ["仅字词", "Words only"];
  if (meaning === null) return ["字词检索", "Words only"];
  const { here, ready, all, waits } = meaning;
  if (waits) return ["仅字词 · 语义暂停", "Words only · meaning paused"];
  if (ready < all) return fill(["语义索引 {pct}%", "Meaning {pct}%"], { pct: Math.floor(ready / all * 100) });
  return here ? ["字词 + 语义 · 本机", "Words + meaning · Local"] : ["字词 + 语义 · 远程", "Words + meaning · Remote"];
}

export function meaningNote({ model, ready, all, waits }: Meaning): Words {
  const base = fill(["{model}：语义 {ready}/{all} 篇", "{model}: meaning {ready}/{all} notes"], { model: asWritten(model), ready, all });
  return waits ? fill(["{base} · {why}", "{base} · {why}"], { base, why: pair(waits) }) : base;
}

const attachmentTitle: Words = ["附件里能搜到什么？", "What can I find in attachments?"];

function attachmentScope({ form, platform }: Status) {
  const mb = asWritten(String((form === "computer" ? COMPUTER_BYTES : MOBILE_BYTES) / 1_000_000));
  if (form !== "computer") return [
    sentence(["手机和平板只按文件名搜索附件，不搜索正文，也不识别图片或扫描页中的文字。", "Phones and tablets search attachment names only. To search inside files or recognize text in pictures and scans, use a supported computer."], {}),
    sentence(["如需摘录，可请 Agent 单独读取一个不超过 {mb} MB 的文件，支持带文字层的 PDF、Word 文档、白板和文本文件。", "You can still ask an agent for excerpts from one PDF with embedded text, Word document (DOCX), Canvas or text file up to {mb} MB."], { mb }),
  ];
  const documents = sentence([
    "可搜索 PDF、Word 文档、白板和文本文件中的文字，包括 CSV 和用制表符分隔的表格。每个文件最多 {mb} MB。",
    "Search reads text in PDF, DOCX, Canvas and text files, including CSV and TSV, up to {mb} MB per file.",
  ], { mb });
  if (platform === "linux") return [documents, sentence([
    "在这台电脑上，Orbit 不识别图片和扫描页中的文字。图片、扫描件和其他不支持的格式请按文件名查找。",
    "On Linux, Orbit doesn’t recognize text in pictures or scans. Find these and other unsupported files by name.",
  ], {})];
  return [
    documents,
    sentence([
      "支持本机文字识别的电脑可读取 {formats} 图片中的文字，每份 PDF 最多识别 {pages} 页扫描件。",
      "On macOS and Windows, local text recognition can read {formats} images and up to {pages} scanned pages per PDF.",
    ], { formats: [OCR_FORMATS.join("、"), OCR_FORMATS.join(", ")], pages: asWritten(String(OCR_PAGE_LIMIT)) }),
    platform === "windows" && sentence(["Windows 需要相应的识别语言包和图像解码器。", "Windows needs the matching language packs and image codecs."], {}),
    sentence([
      "其他格式和没有可识别文字的图片请按文件名查找，不支持以图搜图。",
      "For other formats and pictures without readable text, search by filename. Search can’t match visually similar images.",
    ], {}),
  ];
}

export function foot(answer: Answer | null, next: () => void, back: (() => void) | undefined, status: Status, setup?: Exit) {
  const details = popover({
    title: answer ? ["搜索范围", "What was searched"] : attachmentTitle,
    draw: () => [
      answer && sentence(["{coverage}", "{coverage}"], { coverage: coverage(answer) }),
      answer && status.meaning && sentence(["{note}", "{note}"], { note: meaningNote(status.meaning) }),
      ...attachmentScope(status),
    ],
  });
  if (!answer) return h(FootLine, {}, h(Button, { label: attachmentTitle, icon: "paperclip", onPress: details }));
  const known = status.meaning === undefined ? null : meaningLabel(status.form, status.meaning);
  const { notes, of } = answer.looked, whole = notes >= of;
  const read = fill(whole ? ["已查找全部 {of} 篇笔记", of === 1 ? "Searched 1 note" : "Searched all {of} notes"] : ["已查找 {notes}/{of} 篇笔记", "Searched {notes} of {of} notes"], { notes, of });
  const label = answer.left.some(one => one.why !== "private") ? fill(["{read}，有内容没有查找", "{read}, some content was left out"], { read }) : read;
  return h(FootLine, {}, [
    h(Button, { label: known ? fill(["{label} · {known}", "{label} · {known}"], { label, known }) : label, onPress: details }),
    setup && h(Button, { ...setup, tone: "quiet" }),
    back && h(UnfoldingAction, { label: ["上一页", "Previous page"], icon: "chevron-left", words: "icon", onPress: back }),
    answer.next && h(UnfoldingAction, { label: ["下一页", "Next page"], icon: "chevron-right", words: "icon", onPress: next }),
  ]);
}
