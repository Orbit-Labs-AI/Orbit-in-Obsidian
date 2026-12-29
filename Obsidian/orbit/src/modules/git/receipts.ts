import {
  backupChanged, backupReceipts, gitDesk, readReceipt, receiptScope, type SignedReceipt,
} from "../../contracts/git-backup.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { digest, type Context, type Eye, type Rec, type Tx } from "../../kernel/index.ts";

type Row = Rec<typeof backupReceipts>;
type Receipt = NonNullable<ReturnType<typeof readReceipt>> & { id: Row["receipt"]; time: number };

function receiptId({ line, key, signature }: SignedReceipt): Row["receipt"] {
  return `receipt:${digest(JSON.stringify([line, key, signature]))}`;
}

class Times {
  readonly #records = new Map<Row["receipt"], Receipt>();
  #order: Receipt[] | null = null;

  #add(row: Row) {
    const body = readReceipt(row.line);
    if (!body || row.receipt !== receiptId(row)) return;
    const item = { ...body, id: row.receipt, time: Date.parse(body.at) };
    this.#records.set(item.id, item);
    if (this.#order && (this.#order.at(-1)?.time ?? -Infinity) < item.time) this.#order.push(item);
    else this.#order = null;
  }

  rebuild(rows: Iterable<Row>) {
    this.#records.clear();
    this.#order = null;
    for (const row of rows) this.#add(row);
  }

  apply(rows: readonly Row[], removed: readonly Row["receipt"][]) {
    for (const id of removed) if (this.#records.delete(id)) this.#order = null;
    for (const row of rows) {
      if (this.#records.delete(row.receipt)) this.#order = null;
      this.#add(row);
    }
  }

  newest() {
    return this.#order ??= [...this.#records.values()].sort((a, b) => a.time - b.time || Number(a.partial) - Number(b.partial));
  }
}

export function gitReceipts(context: Context) {
  let identity: IdentityReads | undefined;
  const changed = () => context.emit(backupChanged, null);
  const times = context.index(backupReceipts, () => new Times(), changed);
  context.defer(context.items(identityReads, ([item]) => {
    if (identity === item?.code) return;
    identity = item?.code;
    changed();
  }));
  context.hear(identityChanged, changed);
  const scope = () => context.has(receiptScope) ? context.use(receiptScope).current() : null;

  async function latest(eye: Eye) {
    const vault = await scope(), reads = identity;
    if (!vault || !reads) return null;
    const order = times.newest();
    for (let i = order.length - 1; i >= 0; i--) {
      eye.signal.throwIfAborted();
      const candidate = order[i]!;
      if (candidate.vault !== vault) continue;
      const proof = eye.get(backupReceipts, candidate.id);
      if (!proof || receiptId(proof) !== candidate.id) continue;
      const check = await reads.verify("git-backup", proof);
      if (!check.ok || !check.mine || check.agent !== null || check.key !== proof.key) continue;
      if (await scope() !== vault || identity !== reads) return null;
      return { at: candidate.at, partial: candidate.partial };
    }
    return null;
  }

  return {
    async backupStatus(_: unknown, eye: Eye) {
      const receipt = await latest(eye);
      return { local: context.has(gitDesk) ? context.use(gitDesk).status() : null, receipt };
    },
    recordReceipt: {
      async look() {
        const signed = context.use(gitDesk).latest();
        if (!signed || readReceipt(signed.line)?.vault !== await scope()) return null;
        return signed;
      },
      do(tx: Tx, _: unknown, signed: SignedReceipt | null) {
        if (!signed || context.use(gitDesk).latest()?.signature !== signed.signature) return { recorded: false };
        const key = receiptId(signed);
        if (tx.get(backupReceipts, key)) return { recorded: false };
        tx.create(backupReceipts, { line: signed.line, key: signed.key, signature: signed.signature }, { key });
        return { recorded: true };
      },
    },
  };
}
