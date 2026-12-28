import { notes } from "../contracts/platform.ts";
import type { Collection, Context, Rec } from "../../../../src/kernel/index.ts";

export interface Page<C extends Collection<any>> {
  readonly path: string;
  readonly of: C;
  write(rows: readonly Rec<C>[]): Promise<readonly string[]>;
  isOwn(line: string): boolean;
}
const QUIET = 60_000, DAY = 86_400_000;

// The page is made from the records and never read back. One device writes it: the one that made the newest act.
// Lines that people typed into it stay below.
export function keepPage<C extends Collection<any>>(context: Context, page: Page<C>): void {
  const files = context.use(notes);
  let rows: readonly Rec<C>[] = [];
  const later = (): void => context.work.after(QUIET, page.path, () => write());
  const write = (): Promise<void> => context.work.run({ keys: [`note:${page.path}`], lane: "idle" }, async () => {
    const newest = context.newest(page.of);
    if (!newest || (newest.device !== context.device && Math.abs(context.now() - Date.parse(newest.at)) < DAY)) return;
    const own = await page.write(rows), had = await files.read(page.path);
    const typed = had?.split(/\r?\n/).filter(line => line.trim() !== "" && !own.includes(line) && !page.isOwn(line)) ?? [];
    const text = [...own, ...typed.length ? ["", ...typed] : [], ""].join("\n");
    if (text !== had && !await files.replace(page.path, had, text)) later();
  });
  context.live(page.of, {}, all => { rows = all; later(); });
  files.watch(page.path, later, context.signal);
}
