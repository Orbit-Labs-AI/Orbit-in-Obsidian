import { deviceLog, diagnosticFields, diagnosticRow, logLimit, type recent, type Diagnostic, type DiagnosticRow } from "../../contracts/system.ts";
import type { Look, Of, Tx } from "../../kernel/index.ts";

const monthOf = (row: DiagnosticRow) => new Date(row.at).toISOString().slice(0, 7);

export class DeviceLog {
  #rows: DiagnosticRow[] = [];
  #through = 0;
  #dropped = 0;
  #aside = 0;
  readonly #watching = new Set<() => void>();

  constructor(look: Look) {
    for (const month of [...look.all(deviceLog)].sort((a, b) => a.through - b.through)) {
      this.#through = month.through;
      for (const row of month.rows) {
        const checked = diagnosticRow.check(row);
        if (checked.ok) this.#rows.push(checked.value);
      }
    }
    this.#rows = this.#rows.slice(-logLimit);
  }

  get aside() { return this.#aside; }

  watch(update: () => void) {
    this.#watching.add(update);
    update();
    return () => { this.#watching.delete(update); };
  }

  record(entry: Diagnostic, at: number) {
    if (!entry || typeof entry !== "object") return false;
    const { step, level, ms, count } = entry;
    const clean = diagnosticFields.check({ step, level, ms: typeof ms === "number" && ms > 0 ? Math.round(ms) : ms, count });
    if (!clean.ok) return false;
    if (step === "store.aside") {
      if (count === undefined || count === this.#aside || level !== (count ? "warning" : "resolved")) return false;
      this.#aside = count;
    }
    if (this.#rows.length === logLimit) { this.#rows.shift(); this.#dropped++; }
    this.#rows.push({ ...clean.value, at });
    this.#through++;
    for (const update of this.#watching) update();
    return true;
  }

  recent({ module, step, level, since, limit = logLimit }: Of<typeof recent.input> = {}) {
    const after = since ? Date.parse(since) : 0;
    return this.#rows.filter(row => row.at >= after && (!module || row.step.startsWith(module + ".")) &&
      (!step || step === row.step) && (!level || level === row.level)).slice(-limit).reverse();
  }

  stats(look: Look) {
    const saved = Math.max(0, ...Array.from(look.all(deviceLog), month => month.through));
    return { retained: this.#rows.length, pending: Math.min(this.#rows.length, this.#through - saved), dropped: this.#dropped };
  }

  save(tx: Tx) {
    const { pending } = this.stats(tx);
    if (!pending) return;
    const months = new Set(this.#rows.slice(-pending).map(monthOf));
    for (const month of months) {
      const rows = this.#rows.filter(row => monthOf(row) === month);
      const page = { rows, through: this.#through };
      if (tx.get(deviceLog, month)) tx.change(deviceLog, month, page);
      else tx.create(deviceLog, page, { key: month });
    }
  }
}
