import { cardPart, cards } from "../../contracts/cards.ts";
import { net } from "../../contracts/platform.ts";
import { digest, implement, looking, Refusal } from "../../../../../src/kernel/index.ts";

export default implement(cardPart, context => ({
  operations: {
    fetchCard: looking({
      async *look({ url }: { url: string }, eye) {
        if (!/^https?:\/\//.test(url)) throw new Refusal("invalid", "url: an address that begins with https://", { path: "url" });
        yield "asking" as const;
        const page = await context.use(net).text(url, eye.signal);
        yield "reading" as const;
        const { read } = await import("./read.ts");
        return read(page, url);
      },
      do(tx, { url }, seen) {
        const id = digest(url);
        if (tx.get(cards, id)) tx.change(cards, id, seen); else tx.create(cards, { url, ...seen }, { key: id });
        return { id };
      },
    }),
  },
}));
