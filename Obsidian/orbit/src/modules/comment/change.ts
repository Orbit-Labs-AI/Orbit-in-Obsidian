import {
  commentRefusals, comments, listWordings, namesFit, said, threads, updateComment, visibleThread,
  type Comment, type CommentKey, type Said,
} from "../../contracts/comment.ts";
import { Refusal, resolveConflict, same, type By, type Change, type Context, type Eye, type Look, type Of, type Speaker, type Stamp, type Tx } from "../../kernel/index.ts";
import { isCredited } from "../../shared/record-credit.ts";
import type { destinations, Destination } from "./privacy.ts";
import { threadReadable } from "./read/match.ts";
import { authorToolsFor, commentStateOf, PrivateGate, writerOf } from "./read/scope.ts";
import { resolveTarget, type ReadEnv } from "./read/targets.ts";
import { checkAuthorRight, checkEditRight, unsettled, type AuthorCredit } from "./rules.ts";

type Places = ReturnType<typeof destinations>;
type Wording = Of<typeof listWordings.output>["wordings"][number];

export function checkedWording(text: string, names: Said["names"]): Said {
  if (!text.trim()) throw new Refusal("empty", commentRefusals.empty);
  const value = { text, names };
  if (!namesFit(value)) throw new Refusal("invalid", {
    zh: "引用的位置超出了评论内容范围", en: "Mention offsets do not fit the comment text",
  });
  return value;
}

const missing = () => new Refusal("missing", listWordings.refuses.missing);

/** The words are the earlier author's; whoever brought them over answers for that with his key. */
const broughtOver = ({ by: broughtBy, at: _, ...signed }: Stamp, { by, at, ...old }: NonNullable<Change["old"]>): Stamp =>
  ({ ...signed, device: null, old: { ...old, ...broughtBy && { broughtBy } }, ...by && { by }, ...at && { at } });

function visible(look: Pick<Look, "get" | "all">, id: CommentKey) {
  const row = look.get(comments, id);
  if (!row?.thread || unsettled(row, ["thread"]) || commentStateOf(row) !== "here") throw missing();
  const parent = visibleThread(look, row.thread);
  if (!parent || !threadReadable(parent) || row.$.private !== parent.$.private) throw missing();
  return { row, parent };
}

export function onComment<I extends { readonly comment: CommentKey }>(
  places: Places, work: (tx: Tx, input: I, row: Comment) => void,
) {
  return {
    checkUndo: places.checkUndo,
    async look({ comment }: I, eye: Eye) {
      const { parent } = visible(eye, comment);
      return places.check(parent.on, eye, parent);
    },
    do(tx: Tx, input: I, plan: Destination) {
      const { row, parent } = visible(tx.visible, input.comment);
      places.verify(plan, parent.on, tx.visible, parent);
      work(tx, input, row);
    },
  };
}

export async function settleOwnWords(context: Context, caller: Speaker, key: CommentKey, credit: AuthorCredit) {
  if (caller.by.agent || caller.by.person !== context.me) return;
  const row = context.get(comments, key);
  if (!row?.thread || !row.$.open.length) return;
  const alternatives = row.$.open.flatMap(issue => issue.is === "other-value" && issue.field === "said" ? [issue.wrote] : []);
  if (!alternatives.length || row.$.open.some(issue => !(issue.is === "other-value" && issue.field === "said") &&
    !(issue.is === "in-question" && issue.field.startsWith("reactions/")))) return;
  const shown = context.wrote(comments, key, "said");
  if (!shown || checkEditRight(row, shown, caller.by, credit)) return;
  const all = [shown, ...alternatives];
  if (all.some(made => !made.at || made.by?.agent || checkAuthorRight({ $: { made } }, caller.by, credit))) return;
  const parent = visibleThread(context, row.thread);
  if (!parent || parent.$.private !== row.$.private || !threadReadable(parent)) return;
  const later = all.reduce((a, b) => a.at === b.at ? a.act > b.act ? a : b : a.at! > b.at! ? a : b);
  try {
    await caller.call(resolveConflict, { of: comments.id, key, field: "said", take: later.act }, { expect: row.$.revision });
  } catch (error) {
    if (!(error instanceof Refusal && error.code === "changed" && context.get(comments, key)?.$.revision !== row.$.revision)) throw error;
  }
}

export function changesToComments(places: Places, creditOf: (by: By) => AuthorCredit, env: ReadEnv) {
  return {
    updateComment: onComment<Of<typeof updateComment.input>>(places, (tx, { comment, text, names = [] }, row) => {
      const problem = checkEditRight(row, tx.wrote(comments, comment, "said"), tx.by, creditOf(tx.by));
      if (problem) throw new Refusal(problem, updateComment.refuses[problem]);
      const value = checkedWording(text, names);
      if (!same(value, row.said)) tx.change(comments, comment, { said: value });
    }),
    async listWordings({ comment, most = 20, after }: Of<typeof listWordings.input>, eye: Eye) {
      const { row, parent } = visible(eye, comment);
      const gate = new PrivateGate(eye, env.context.me);
      if (row.$.private && !gate.check()) throw missing();
      if (row.$.private && eye.by.agent) throw new Refusal("private", listWordings.refuses.private);
      const [register, identity] = await Promise.all([env.register(), env.identity()]);
      if (!await resolveTarget(parent.on, parent.$.private, eye, env, register, gate)) throw missing();
      const tools = authorToolsFor(eye, env, identity);
      const wordings: Wording[] = [];
      let more: string | null = after ?? null;
      do {
        const page = await eye.past({ records: [comment], most: most - wordings.length, ...more && { before: more } });
        for (const { act, stamp } of page.acts) {
          if (act.op === resolveConflict.id && !act.undoes) continue;
          const change = act.do.find(one => one.in === comments.id && one.id === comment && Object.hasOwn(one.set, "said"));
          if (!change) continue;
          const value = said.check(change.set.said);
          if (!value.ok) continue;
          const told = change.old ? broughtOver(stamp, change.old) : stamp;
          const credited = isCredited(told, { workspace: env.context.workspace.kind, private: row.$.private, identity });
          wordings.push({ by: writerOf(credited ? told : stamp, tools), at: told.at ?? null, text: value.value.text });
        }
        more = page.next;
      } while (more && wordings.length < most);
      const current = visible(eye, comment);
      if (current.row.$.revision !== row.$.revision || current.parent.on !== parent.on) throw missing();
      return { wordings, more };
    },
  };
}
