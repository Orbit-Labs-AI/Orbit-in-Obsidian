import { collection, contract, maybe, one, operation, shape, text } from "../../../../src/kernel/index.ts";

const link = text(2000);
export const cards = collection({ id: "cards", feature: "card.records", key: { id: text(40) }, fields: { url: link, title: text(500), site: maybe(text(200)), about: maybe(text(2000)), image: maybe(link) } });

export const fetchCard = operation({
  name: "cards.fetch", does: "reach", feature: "card.unfurl", words: { en: "Make a card of a link", zh: "生成链接卡片" },
  input: shape({ url: link }), output: shape({ id: text(40) }), progress: one("asking", "reading"),
});

export const cardPart = contract({ id: "cards", words: { en: "Link cards", zh: "链接卡片" }, collections: [cards], operations: { fetchCard } });
