import { cardCache, deleteCache, lookDialog } from "../../contracts/card.ts";
import type { Line, Lines, Words } from "../../kernel/index.ts";

const PRIVACY_SAYS: Words = {
  zh: "加载预览时，Orbit 会连接该网站。如果你使用代理，Orbit 会向 Cloudflare 查询网站地址，查询失败时改用阿里公共 DNS。它们能看到网站域名，看不到具体页面和你的笔记。",
  en: "To load a preview, Orbit connects to the website. If you use a proxy, Orbit asks Cloudflare for the site’s address, or AliDNS if Cloudflare does not answer. They see the site’s name, not the page or your note.",
};

export const keptLines: Lines = (stay, show) => stay.live(cardCache, {}, rows => {
  const count = rows.length;
  const lines: readonly Line[] = [
    {
      kind: "row",
      id: "card.kept.look",
      name: lookDialog.name,
      what: { zh: "打开带预览的窗口，对照一张示例卡片调整链接卡片的外观。", en: "Opens a window with a sample card, in which you see each change to the look of link cards." },
      control: { words: { zh: "打开", en: "Open" }, act: { opens: lookDialog, input: {}, name: { zh: "调整卡片外观与预览", en: "Customize card look" } } },
    },
    {
      kind: "row",
      id: "card.kept.count",
      name: { zh: "这台设备保存的链接卡片", en: "Link cards kept on this device" },
      what: count === 0
        ? { zh: "没有保存任何卡片。加载过的卡片会保存在这里，离线时也能显示。", en: "No cards kept. Cards that were loaded are kept here and also appear offline." }
        : { zh: `已保存 ${count} 张，离线时也能显示。清除后，再次看到链接时重新加载。`, en: `${count} ${count === 1 ? "card" : "cards"} kept, which also appear offline. After clearing, a card loads again when you next see its link.` },
      ...count > 0 && { control: { words: { zh: "清除", en: "Clear" }, act: { by: deleteCache, input: {}, expect: rows.map(row => row.$.revision), name: { zh: "清除缓存", en: "Clear" } } } },
    },
    {
      kind: "row",
      id: "card.kept.privacy",
      name: { zh: "加载时的网络连接", en: "Connections while loading" },
      what: PRIVACY_SAYS,
    },
  ];
  show(lines);
});
