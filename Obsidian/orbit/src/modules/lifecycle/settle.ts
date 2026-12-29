import { ensureFile, fileKey, registeredFiles, type FileKey } from "../../contracts/document.ts";
import { archiveFolder, archiveOf, inArchive, kept, limits, moves, outcomes, retryMove, settle } from "../../contracts/lifecycle.ts";
import { approvedReturn } from "./back.ts";
import { files, Refusal, type Context, type Of, type Tx } from "../../kernel/index.ts";
import { candidatePage, candidates, providers, stampFor, stopped, type Candidate, type Check } from "./finds.ts";

const changed = () => new Refusal("outdated", settle.refuses.outdated);
const privateTarget = () => new Refusal("private", ensureFile.refuses.private);

function target(check: Check, tx: Tx, to: string, mine: boolean): FileKey {
  const { context, register } = check;
  let path = to;
  if (to.startsWith("file:")) {
    const key = fileKey.check(to, "to");
    if (!tx.visible.get(registeredFiles, key)) throw changed();
    const state = register.about(key, tx.visible);
    if (state.is !== "here") throw changed();
    path = state.path;
  }
  if (register.privacy(path, tx.visible) !== (mine ? "private" : "shared")) throw privateTarget();
  if (!/\.md$/i.test(path) || inArchive(path, archiveOf(context.setting(archiveFolder)))) {
    throw new Refusal("invalid", { en: "Choose a note outside the archive.", zh: "请选择归档之外的笔记。" });
  }
  const file = context.use(files).get(path);
  if (!file || file.folder || file.path !== path) throw changed();
  const existing = register.keyOf(path, tx.visible);
  if (existing && !tx.visible.get(registeredFiles, existing)) throw changed();
  return tx.do(ensureFile, { path }).file;
}

function keep(tx: Tx, item: Candidate) {
  const key = item.row.id, files = item.row.files.map(link => link.file);
  const before = tx.visible.get(kept, key);
  if (!before) tx.create(kept, { files }, { key, private: item.private });
  else {
    if (before.$.private !== item.private) throw privateTarget();
    tx.change(kept, key, { files: { add: files, remove: before.files.filter(file => !files.includes(file)) } });
  }
}

type Input = Of<typeof settle.input>;

export function settleItems(check: Check) {
  return {
    async look() {
      if (!check.ready()) throw changed();
      return providers(check);
    },
    do(tx: Tx, { stamp, items }: Input, from: Awaited<ReturnType<typeof providers>>) {
      const [shared, personal] = stamp.split(".");
      if (!shared || !personal || !items.length || new Set(items.map(item => item.id)).size !== items.length) throw changed();
      const current = candidates(check, tx.visible, from);
      const mine = current.find(item => item.id === items[0]!.id)?.private;
      if (mine === undefined) throw changed();
      const expected = mine ? personal : shared;
      const limit = Number(expected.split(":")[0]);
      if (!Number.isInteger(limit) || limit < 1 || limit > limits.page) throw changed();
      const page = candidatePage(current.filter(item => item.private === mine), limit);
      if (stampFor(page, mine) !== expected) throw changed();
      const shown = new Map(page.map(item => [item.row.id, item]));
      const vault = check.context.use(files);
      const selected = items.map(({ id, choice, to }) => {
        const item = shown.get(id);
        if (!item || !item.row.choices.includes(choice) || (choice === "attach") !== (to !== undefined)) throw changed();
        if (item.row.files.some(link => link.is === "deleted" && (!link.path || vault.get(link.path)))) throw changed();
        return { item, choice, to };
      });
      for (const { item, choice, to } of selected) {
        if (choice === "keep") keep(tx, item);
        else if (choice === "attach") {
          const entry = item.archive ?? item.remove;
          if (!entry?.attach || !to) throw changed();
          const key = target(check, tx, to, mine);
          for (const link of item.row.files) entry.attach(tx, link.file, key);
        } else {
          const entry = choice === "archive" ? item.archive : item.remove;
          if (!entry) throw changed();
          entry.take(tx, choice);
        }
      }
      return { settled: items.length };
    },
  };
}

export function retry(context: Context, tx: Tx, { ticket }: Of<typeof retryMove.input>) {
  const move = tx.visible.get(moves, ticket), result = tx.visible.get(outcomes, ticket);
  const confirmed = move?.$.made.old && move.action === "archive" && result?.returning?.length &&
    tx.by.person === context.me && approvedReturn(context, tx.wrote(outcomes, ticket, "returning"));
  if (!move || !confirmed && (move.$.made.by?.person !== tx.by.person || !move.$.made.device)) {
    throw new Refusal("not-allowed", { en: "Only the person who began this move can try it again.", zh: "只有发起这次移动的人可以重试。" });
  }
  if (move.$.open.length || !result || !stopped(result.state)) throw changed();
  tx.change(outcomes, ticket, { state: "retrying" });
}
