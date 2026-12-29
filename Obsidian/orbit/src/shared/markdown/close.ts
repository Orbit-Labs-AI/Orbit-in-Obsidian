import { parse } from "./parser.ts";

export function closeFence(text: string) {
  const tree = parse(text);
  const fence = tree.issues.findLast(issue => issue.kind === "unclosed-fence")?.block;
  return fence?.kind === "code" ? text + (text.endsWith("\n") ? "" : "\n") + tree.prefix(fence) + fence.fence : text;
}
