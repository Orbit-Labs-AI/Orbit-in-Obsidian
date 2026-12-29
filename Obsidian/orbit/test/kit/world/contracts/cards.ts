import { collection, contract, maybe, one, operation, shape, text, writes } from "../../../../src/kernel/index.ts";
import { called } from "./called.ts";
import { net } from "./platform.ts";

const link = text(2000);
export const cards = collection({ id: "cards", feature: "card.records", key: { id: text(40) }, fields: { url: link, title: text(500), site: maybe(text(200)), about: maybe(text(2000)), image: maybe(link) } });

export const fetchCard = operation({
  id: "cards.fetch", does: "write", agent: "may", feature: "card.unfurl", ...called("Make a card of a link", "生成链接卡片"), uses: [net],
  input: shape({ url: link }), output: shape({ id: text(40) }), progress: one(["asking", "reading"]),
  writes: [writes(cards, { create: true, fields: ["title", "site", "about", "image"] })],
});

export const cardPart = contract({ id: "cards", name: { en: "Link cards", zh: "链接卡片" }, collections: [cards], operations: { fetchCard } });
