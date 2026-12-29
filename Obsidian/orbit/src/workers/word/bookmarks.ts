import type { DocxApi } from "./context.ts";
import type * as DocxModule from "docx";
import type { Still } from "../../shared/still.ts";
import type { BuildContext } from "./context.ts";
import { makeBookmarkName } from "./sanitize.ts";

export function preIndexBookmarks(blocks: readonly Still[], ctx: BuildContext) {
  const used = new Set<string>();
  let headingCounter = 1;
  let blockCounter = 1;
  const walk = (list: readonly Still[]) => {
    for (const block of list) {
      if (block.is === "heading") {
        const bm = makeBookmarkName(block.id, "sec_" + headingCounter++, used);
        ctx.blockBookmarks.set(block, bm);
        if (block.id && !ctx.bookmarkById.has(block.id)) {
          ctx.bookmarkById.set(block.id, bm);
        }
      } else if (block.id) {
        const bm = makeBookmarkName(block.id, "blk_" + blockCounter++, used);
        ctx.blockBookmarks.set(block, bm);
        if (!ctx.bookmarkById.has(block.id)) {
          ctx.bookmarkById.set(block.id, bm);
        }
      }
      if (block.is === "quote" || block.is === "callout" || block.is === "group") {
        walk(block.blocks);
      } else if (block.is === "list") {
        for (const item of block.items) {
          if (item.id) {
            const bm = makeBookmarkName(item.id, "item_" + blockCounter++, used);
            ctx.itemBookmarks.set(item, bm);
            if (!ctx.bookmarkById.has(item.id)) {
              ctx.bookmarkById.set(item.id, bm);
            }
          }
          if (item.blocks) walk(item.blocks);
        }
      }
    }
  };
  walk(blocks);
}

export function bookmarked(
  docx: DocxApi,
  id: string | undefined,
  children: DocxModule.ParagraphChild[],
): DocxModule.ParagraphChild[] {
  return id ? [new docx.Bookmark({ id, children })] : children;
}
