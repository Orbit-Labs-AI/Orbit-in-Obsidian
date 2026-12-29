import { commentLink, commentRefusals, comments, visibleThread, type Comment } from "../../../contracts/comment.ts";
import { openNew } from "../../../contracts/detail.ts";
import { linkAddress } from "../../../contracts/links.ts";
import { createTask, limits } from "../../../contracts/task.ts";
import { Refusal } from "../../../kernel/index.ts";
import { toast } from "../../../ui/index.ts";
import { sliceSafe } from "../read/match.ts";
import { firstWords } from "../window/preview.ts";
import { words } from "../window/words.ts";
import type { ThreadGround } from "./part.ts";

function address(at: ThreadGround, one: Comment) {
  const { stay } = at, thread = one.thread && visibleThread(stay, one.thread);
  if (!thread || thread.thread !== at.thread.peek().thread || thread.$.private || one.$.private || !at.canShare()) {
    throw new Refusal("private", commentRefusals.private);
  }
  if (stay.get(comments, one.comment)?.$.revision !== one.$.revision) throw new Refusal("changed", commentRefusals.stale);
  return linkAddress(commentLink, { thread: thread.thread, comment: one.comment }, stay.workspace.name);
}

export async function copyText(at: ThreadGround, id: string, text: string) {
  try {
    await at.ground.win.peek().navigator.clipboard.writeText(text);
  } catch {
    throw new Refusal("no-clipboard", { zh: "无法复制到剪贴板。", en: "Could not copy to the clipboard." });
  }
  toast(at.ground, { key: "comment-copy:" + id, text: words.copied });
}

export function copyLink(at: ThreadGround, one: Comment) {
  return copyText(at, one.comment, address(at, one));
}

export async function makeTask(at: ThreadGround, one: Comment) {
  const link = address(at, one).replaceAll("(", "%28").replaceAll(")", "%29");
  const say = (text: readonly [string, string]) => text[at.host.language.peek() === "zh" ? 0 : 1];
  const title = sliceSafe(firstWords(one.said.text, { picture: say(words.picture), formula: say(words.formula) }), limits.title);
  await at.stay.call(openNew, { by: createTask.id, with: { title, description: `[${say(words.commentLink)}](${link})` } });
}
