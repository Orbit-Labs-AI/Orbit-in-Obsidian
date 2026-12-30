import type { Group, Name, Topic } from "../../contracts/config.ts";

export function words(zh: string, en: string): Name {
  return { zh, en };
}

export function advanced(id: string, name: Name, says: Name, options: Omit<Group, "level" | "id" | "name" | "says">): Group {
  return { id, level: "advanced", name, says, ...options };
}

export function topic(of: readonly string[], zh: string, en: string): Topic {
  return { of, zh, en };
}

export const foldersToScan = topic(["document.watched-folders", "document.excluded-folders"], "文件夹扫描范围", "folders to scan");
export const archiveTopics = [
  topic(["lifecycle.archive-folder", "lifecycle.archive-days"], "归档", "archives"),
  topic(["lifecycle.attachment-lists"], "附件清单", "attachment lists"),
];
export const comments = topic(["comment."], "评论", "comments");
export const diagrams = topic(["diagram."], "示意图", "diagrams");
