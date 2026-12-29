import { notes } from "../contracts/platform.ts";
import { digest, type Collection, type Context, type Rec } from "../../../../src/kernel/index.ts";

export interface Page<C extends Collection<any>> {
  readonly path: string;
  readonly of: C;
  write(rows: readonly Rec<C>[]): Promise<readonly string[]>;
}
const QUIET = 60_000, DAY = 86_400_000;
const END = "<!-- orbit:end -->";
const REGION = /<!-- orbit:start:([a-z0-9]+) -->\n([\s\S]*?)<!-- orbit:end -->/;
export const region = (lines: readonly string[]) => {
  const body = lines.join("\n") + "\n";
  return "<!-- orbit:start:" + digest(body) + " -->\n" + body + END;
};

export function keepPage<C extends Collection<any>>(context: Context, page: Page<C>): void {
  const files = context.use(notes);
  let rows: readonly Rec<C>[] = [], asked: string | undefined;
  const later = (): void => context.work.after(QUIET, page.path, () => write());
  const write = (): Promise<void> => context.work.run({ keys: [`note:${page.path}`], lane: "idle" }, async () => {
    const newest = context.newest(page.of, "shared");
    if (!newest || (newest.device !== context.device && newest.at && Math.abs(context.now() - Date.parse(newest.at)) < DAY)) return;
    const own = region(await page.write(rows)), had = await files.read(page.path), mark = had && REGION.exec(had);
    const text = mark ? had!.slice(0, mark.index) + own + had!.slice(mark.index + mark[0].length) : own + "\n";
    if (text === had) return;
    if (had && (!mark || digest(mark[2]!) !== mark[1])) {
      if (asked === had) return;
      asked = had;
      if (!await files.review(page.path, had, text)) return;
    }
    if (!context.signal.aborted && !await files.replace(page.path, had, text)) later();
  });
  context.live(page.of, { where: row => !row.$.private }, all => { rows = all; later(); });
  files.watch(page.path, later, context.signal);
}
