import type { MetricsCommand } from "../../contracts/metrics.ts";
import { Live } from "./live.ts";
import { Past } from "./past.ts";
import { Store } from "./store.ts";

export function program(post: (reply: unknown) => void) {
  let store: Store, live: Live, past: Past;
  const run = async (message: MetricsCommand) => {
    switch (message.do) {
      case "open": {
        store = await Store.open(message.store, message.memory);
        live = new Live(store, message);
        past = new Past(store, message.bulk);
        return { memory: !!store.memory, fresh: !(await store.get<{ ready: boolean }>("vault"))?.ready };
      }
      case "compare": return live.compare(message.notes);
      case "begin": return live.begin(message.day, message.at, message.apart);
      case "sharing": return live.sharing(message.shared, message.at, message.cutoff);
      case "observe": return live.observe(message.seen, message.baseline);
      case "move": return live.move(message.from, message.to, message.title, message.day, message.apart);
      case "attach": return live.attach(message.day, message.apart, message.count);
      case "pending": return live.pending();
      case "kept": return live.kept(message.mark, message.shared);
      case "read": return past.preview(await live.read(message.from, message.to), message.from, message.to);
      case "past": return past.cursor(message.rules, message.again);
      case "commits": return past.plan(message.commits, message.reset, message.head, message.me);
      case "contents": return past.receive(message.contents);
      case "finish": return past.finish();
      case "publish": return past.publish(message.head);
      case "sleep": {
        store.close();
        return store.memory;
      }
    }
  };
  return async (command: MetricsCommand) => {
    try { post({ ok: true, value: await run(command) }); }
    catch { post({ ok: false }); }
  };
}
