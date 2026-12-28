export const id = "00000000-0000-4000-8000-000000000001";
export const page = (title: string, due?: string) => [
  "# 任务与待办", "<!-- orbit-tasks:begin -->", "## todo <!-- orbit-status-section:todo -->",
  "<!-- orbit-task:" + JSON.stringify({
    id, title, due, assignees: ["ada"], blockedBy: [], createdBy: "ada",
    createdAt: "2026-12-01T08:00:00.000Z", links: [], priority: "medium",
  }) + " -->",
  "- [ ] " + title + " ^orbit-" + id,
  "负责：@ada <!-- orbit-meta -->",
  "<!-- orbit-task:end " + id + " -->", "<!-- orbit-tasks:end -->", "",
].join("\n");
