import { openPlace } from "../../contracts/search.ts";
import { files, Refusal, type Context, type Of } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, spanOf, type Place } from "../../shared/markdown/place.ts";
import { FileText } from "../../shared/markdown/text.ts";
import { hash } from "../../shared/markdown/units.ts";
import { screens, toast } from "../../ui/index.ts";
import { isOcrPicture } from "./files.ts";

type Target = Of<typeof openPlace.input>;

export function location(source: string, { at, version, mark }: Target) {
  const { text } = new FileText(source);
  if (!at || !at.startsWith("/") || version && hash(text, 10) !== version) return null;
  const tree = parse(text);
  const match = find(tree, at as Place, true);
  if (match.state !== "same") return null;
  const span = spanOf(tree, match.at);
  if (!mark) return span;
  const from = text.indexOf(mark, span.from);
  return from >= 0 && from + mark.length <= span.to ? { from, to: from + mark.length } : null;
}

export async function showPlace(context: Context, target: Target, closed: (path: string) => boolean) {
  const { file, at, beside } = target;
  const info = !closed(file) && context.use(files).get(file);
  if (!info || info.folder) throw new Refusal("no-file", openPlace.refuses["no-file"]);
  const ui = context.use(screens);
  const page = at && /\.pdf$/i.test(file) && /^page=[1-9]\d{0,6}$/.test(at) ? Number(at.slice(5)) : undefined;
  const picturePage = at === "page=1" && isOcrPicture(file);
  const text = at && /\.md$/i.test(file) ? await ui.notes.text(file) : null;
  const span = text === null ? null : location(text, target);
  if (closed(file)) throw new Refusal("no-file", openPlace.refuses["no-file"]);
  let exact = !at || !!page || picturePage || !!span;
  ui.host.clearDrawers?.(ui.here.win.peek());
  await ui.notes.show(file, span ?? undefined, text === null ? undefined : now => {
    if (new FileText(now).text !== new FileText(text).text) exact = false;
    return exact;
  }, { ...(beside && { beside }), ...(page && { page }) });
  if (!exact) toast(ui.here, { key: "search.changed", text: ["内容已改变，已打开文件但没有标记原文。", "The text changed. The file opened without a highlight."] });
  return exact;
}
