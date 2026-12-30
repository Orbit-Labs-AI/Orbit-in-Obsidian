import {
  below, comments, orderByMade,
  type BelowCode, type BelowComment, type Comment, type CommentAct, type CommentKey, type Thread,
} from "../../../contracts/comment.ts";
import type { AnchorKey } from "../../../contracts/anchor.ts";
import { openIdentity } from "../../../contracts/identity.ts";
import type { Item, Key } from "../../../kernel/index.ts";
import {
  Button, h, inlay, Native, ProofMark, state, UnfoldingAction,
  type Child, type Life, type Live, type ThreadEntry, type ThreadEntryAction,
} from "../../../ui/index.ts";
import { linesOf } from "../rules.ts";
import { drawnQuote, foldCommentText } from "../window/standing.ts";
import { words } from "../window/words.ts";
import { both, type CommentEnv } from "./ground.ts";
import type { CommentPart, ThreadGround } from "./part.ts";
import { partsOf } from "./parts.ts";

export interface ThreadEntries {
  build(
    threadRow: Thread,
    visible: readonly Comment[],
    gone: readonly Comment[],
    options: {
      readonly quotes: ReadonlyMap<string, string>;
      jump(anchor: AnchorKey): () => void;
      restoreComment(row: Comment): Promise<void>;
    },
  ): readonly ThreadEntry[];
  end(): void;
}

export function createThreadEntries(
  env: CommentEnv,
  threadGround: ThreadGround,
  inSight: Live<string>,
): ThreadEntries {
  const { stay, host, fields } = env;
  const own = threadGround.life;
  const parts: readonly CommentPart[] = partsOf({ ...threadGround, around: env.around });
  const others = state<readonly Item<unknown, BelowCode>[]>([]);
  own.own(stay.items(below, found => { others.value = found; }));
  const acts = state<ReadonlyMap<string, ReadonlyMap<Key, readonly CommentAct[]>>>(new Map());

  own.effect(() => {
    const ids = inSight.value.split(" ").filter(Boolean) as CommentKey[];
    const stops = others.value.flatMap(({ id, code }) =>
      code?.acts ? [code.acts(stay, ids, found => { acts.value = new Map(acts.peek()).set(id, found); })] : [],
    );
    return () => { for (const stop of stops) stop(); };
  });

  const actsOn = (on: CommentKey): ThreadEntryAction[] =>
    [...acts.value.values()].flatMap(found => found.get(on) ?? []).map(({ id, icon, name, quiet, run }) => ({
      id,
      icon,
      label: both(name),
      ...!quiet && { stays: true },
      onPress: async ({ event }) => { await env.attempt(() => run(env.pressed(event))); },
    }));

  const unasked = (row: Comment): Child => {
    const asker = env.around.asker.value;
    return asker && h(Native, { key: "unasked:" + row.comment, mount: (element: HTMLElement, own: Life) =>
      own.own(asker.box.under(row.comment, element)) });
  };
  const beneath = (row: Comment): Child => [
    unasked(row),
    ...others.value.flatMap(({ id, code }) =>
      code?.draw
        ? h(Native, {
            key: id,
            mount: (element: HTMLElement, sub: Life) =>
              inlay(code.draw!, element, sub, stay, { host, input: { on: row.comment } satisfies BelowComment, pressed: event => env.pressed(event) }),
          })
        : [],
    ),
    ...parts.map(part => part.beneath?.(row)).filter((child): child is NonNullable<Child> => Boolean(child)),
  ];

  const entry = (
    row: Comment,
    quotes: ReadonlyMap<string, string>,
    jump: (anchor: AnchorKey) => () => void,
  ): ThreadEntry => {
    const given = actsOn(row.comment), own = parts.flatMap(part => part.acts?.(row) ?? []);
    const actions: ThreadEntryAction[] = [
      ...given.filter(one => one.stays),
      ...own.filter(one => !one.danger),
      ...given.filter(one => !one.stays),
      ...own.filter(one => one.danger),
    ];
    let body = null;
    for (const part of parts) {
      const custom = part.body?.(row);
      if (custom) { body = custom; break; }
    }
    const folded = body ? null : foldCommentText(row.said.text);
    const reactions = parts.flatMap(part => part.reactions?.(row) ?? []);
    const notes = parts.flatMap(part => part.notes?.(row, reactions) ?? []).map(({ id, words, icon, onPress }) =>
      icon ? h(UnfoldingAction, { key: id, icon, label: words, words: "icon", onPress })
        : h(Button, { key: id, label: words, onPress }));
    const named = env.whoOf(row.$.made, [row.$.last], row.$.private);
    const author = named.proof
      ? { ...named.author, mark: h(ProofMark, { key: "proof", proof: named.proof, mode: "badge", onInspect: (key: string) => { void env.stay.call(openIdentity, { source: key }).then(undefined, error => env.host.report(error)); } }) }
      : named.author;
    return {
      id: row.comment,
      at: row.$.made.at ?? "",
      body: body ?? {
        key: row.$.revision,
        draw: (element, sub) => { fields(sub).show(element, { text: row.said.text, shape: "short", note: env.path }); },
      },
      ...folded !== null && { fold: {
        key: row.$.revision + ":fold",
        draw: (element, sub) => { fields(sub).show(element, { text: folded, shape: "short", note: env.path }); },
      } },
      author,
      actions,
      ...(reactions.length > 0 ? { reactions } : {}),
      ...(notes.length > 0 && { notes }),
      block: beneath(row),
      ...(row.about && quotes.has(row.about) ? { anchor: { passage: drawnQuote(quotes.get(row.about)!), onJump: jump(row.about) } } : {}),
    };
  };

  const goneEntry = (
    id: CommentKey,
    kind: "deleted" | "on-its-way",
    goneRow: Comment | undefined,
    restoreComment: (row: Comment) => Promise<void>,
  ): ThreadEntry => ({
    id,
    at: "",
    body: {
      key: kind + ":" + host.language.value,
      draw: element => { element.textContent = env.say(kind === "deleted" ? words.gone : words.onItsWay); },
    },
    ...(goneRow && env.canRestore(goneRow)
      ? { actions: [{ id: "restore", icon: "rotate-ccw", label: words.restore, stays: true, onPress: () => restoreComment(goneRow) }] }
      : {}),
  });

  return {
    build(_threadRow, visible, gone, { quotes, jump, restoreComment }) {
      const goneIds = new Set(gone.map(one => one.comment));
      const placed = new Set<CommentKey>();
      const out: ThreadEntry[] = [];
      for (const line of linesOf(visible, key => stay.fate(comments, key)) ?? []) {
        if (line.is !== "here" && !goneIds.has(line.comment) && !placed.has(line.comment)) {
          placed.add(line.comment);
          out.push(goneEntry(line.comment, line.is, undefined, restoreComment));
        }
      }
      for (const item of [...visible, ...gone].sort(orderByMade)) {
        if (placed.has(item.comment)) continue;
        placed.add(item.comment);
        out.push(goneIds.has(item.comment)
          ? goneEntry(item.comment, "deleted", item, restoreComment)
          : entry(item, quotes, jump));
      }
      return out;
    },
    end() { own.end(); },
  };
}
