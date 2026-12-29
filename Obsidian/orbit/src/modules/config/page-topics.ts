import type { Topic } from "../../contracts/config.ts";

export function topic(of: readonly string[], zh: string, en: string): Topic {
  return { of, zh, en };
}

export const archiveList = topic(["lifecycle.archive-folder", "lifecycle.archive-days", "lifecycle.attachment-lists"], "归档和附件清单", "archives and attachment lists");
export const comments = topic(["comment."], "评论", "comments");
export const diagrams = topic(["diagram."], "示意图", "diagrams");
