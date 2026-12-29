import { cardCache, deleteCache, lookDialog } from "../../contracts/card.ts";
import type { Line, Lines, Press, Words } from "../../kernel/index.ts";

const PRIVACY_SAYS: Words = {
  zh: "加载预览时，Orbit 会连接该网站。如果你使用代理，Orbit 会向 Cloudflare 查询网站地址，查询失败时改用阿里公共 DNS。它们能看到网站域名，看不到具体页面和你的笔记。",
  en: "To load a preview, Orbit connects to the website. If you use a proxy, Orbit asks Cloudflare for the site’s address, or AliDNS if Cloudflare does not answer. They see the site’s name, not the page or your note.",
};

const LOOK_ACT: Press = {
  opens: lookDialog,
  input: {},
  name: { zh: "调整卡片外观与预览", en: "Customize card look" },
  icon: "panel-top",
};

export const keptLines: Lines = (stay, show) => stay.live(cardCache, {}, rows => {
  const count = rows.length;
  const beside: Words = count === 0
    ? { zh: "未保存任何卡片", en: "No cards kept" }
    : { zh: `已保存 ${count} 张`, en: `${count} ${count === 1 ? "card" : "cards"} kept` };
  const acts: Press[] = count > 0
    ? [
        LOOK_ACT,
        {
          by: deleteCache,
          input: {},
          expect: rows.map(row => row.$.revision),
          name: { zh: "清除缓存", en: "Clear" },
          icon: "trash-2",
        },
      ]
    : [LOOK_ACT];
  const lines: readonly Line[] = [
    {
      kind: "item",
      id: "card.kept.count",
      icon: "hard-drive",
      name: { zh: "这台设备保存的链接卡片", en: "Link cards kept on this device" },
      beside,
      acts,
    },
    {
      kind: "says",
      id: "card.kept.privacy",
      says: PRIVACY_SAYS,
      places: {},
    },
  ];
  show(lines);
});
