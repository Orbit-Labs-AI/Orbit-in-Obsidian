import { deviceLog, diagnosticFields, diagnosticRow, logLimit, type recent, type Diagnostic, type DiagnosticRow } from "../../contracts/system.ts";
import type { Look, Of, Tx } from "../../kernel/index.ts";

const key = "recent";

export class DeviceLog {
  #rows: DiagnosticRow[] = [];
  #through = 0;
  #dropped = 0;
  #aside = 0;
  #newer = false;
  readonly #watching = new Set<() => void>();

  constructor(look: Look) {
    for (const page of [...look.all(deviceLog)].sort((a, b) => a.through - b.through)) {
      if (!Array.isArray(page.rows)) continue;
      this.#through = this.savedThrough(page.through);
      for (const row of page.rows.slice(-logLimit)) {
        const checked = diagnosticRow.check(row);
        if (checked.ok) this.#rows.push(checked.value);
      }
    }
    this.#rows = this.#rows.slice(-logLimit);
  }

  get aside() { return this.#aside; }
  get newer() { return this.#newer; }
  get warning() { return diagnosticFields.fields.step.options[this.#newer ? "store.newer" : "store.aside"]; }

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
    if (step === "store.aside" || step === "store.newer") {
      const newer = step === "store.newer";
      if (count === undefined || (count === this.#aside && newer === this.#newer) || level !== (count ? "warning" : "resolved") || (newer && !count)) return false;
      this.#aside = count;
      this.#newer = newer;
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

  private savedThrough(value: number) {
    return Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER - logLimit ? value : 0;
  }

  stats(look: Look) {
    const saved = Math.max(0, ...Array.from(look.all(deviceLog), page => this.savedThrough(page.through)));
    return { retained: this.#rows.length, pending: Math.min(this.#rows.length, this.#through - saved), dropped: this.#dropped };
  }

  save(tx: Tx) {
    const { pending } = this.stats(tx);
    if (!pending) return;
    const page = { rows: this.#rows.slice(), through: this.#through };
    if (tx.get(deviceLog, key)) tx.change(deviceLog, key, page);
    else tx.create(deviceLog, page, { key });
  }
}
