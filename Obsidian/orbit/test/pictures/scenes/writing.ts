import { alone, paths } from "../story.ts";
import type { Stage } from "../kit.ts";
import { INNER } from "../plates.ts";

const HIGH = 1000, GUIDE = "https://coast.example.org/after-the-gale";

export default async function writing(stage: Stage): Promise<void> {
  const tell = stage.say.bind(stage), path = paths(stage.language).home + tell("/密度变化.md", "/Density.md");
  await alone(stage);
  await stage.write(path, tell(
    `B2 在 10 月底的大风后少了三分之一，C3 有礁石挡着，几乎没变。大风最先掀起低潮线的贻贝[^1]。

\`\`\`orbit
numbers: 11 月，每平方米
show: latest B2 岩礁, latest C3 牡蛎礁
from: table below
\`\`\`

\`\`\`orbit
chart: 每平方米的贻贝
from: table below
as: lines
\`\`\`

[大风后怎样巡查岩岸](${GUIDE} "card")

## 数据

| 月份 | B2 岩礁 | C3 牡蛎礁 |
| --- | ---: | ---: |
| 8 月 | 446 | 183 |
| 9 月 | 431 | 190 |
| 10 月 | 412 | 187 |
| 11 月 | 268 | 180 |

[^1]: 《潮间带调查手册》第 3 版，第 5 章。
`,
    `B2 lost a third of its mussels in the gale at the end of October. C3 lies behind the reef and hardly changed. A gale takes the low shore first[^1].

\`\`\`orbit
numbers: November, per m²
show: latest B2 reef, latest C3 oyster bed
from: table below
\`\`\`

\`\`\`orbit
chart: Mussels per m²
from: table below
as: lines
\`\`\`

[Checking a rocky shore after a gale](${GUIDE} "card")

## Data

| Month | B2 reef | C3 oyster bed |
| --- | ---: | ---: |
| August | 446 | 183 |
| September | 431 | 190 |
| October | 412 | 187 |
| November | 268 | 180 |

[^1]: Intertidal Survey Handbook, 3rd edition, chapter 5.
`));
  await stage.call("config.update", { for: "device", set: { "card.fetch-online": false } });
  const { refId } = await stage.call("card.get", { url: GUIDE, titled: true });
  await stage.call("card.set-cache", { put: { refId, url: GUIDE, kind: "web", fetched: Date.parse("2026-11-18T09:50:00"), used: Date.parse("2026-11-18T09:50:00"), publicOnly: true, partial: false, heights: [], data: {
    kind: "web", url: GUIDE, site: "coast.example.org", title: tell("大风后怎样巡查岩岸", "Checking a rocky shore after a gale"),
    description: tell("48 小时内拍下空斑，下一次大潮再数样方。", "Photograph bare patches within 48 hours and count quadrats on the next spring tide."), picture: "", icon: "", author: "", date: "2026-03-02",
  } } });
  await stage.size(INNER, HIGH);
  await stage.openNote(path);
  await stage.bare();
  await stage.hand.run(async (path: string) => {
    const { workspace, vault } = (window as any).app, file = vault.getAbstractFileByPath(path), left = workspace.getMostRecentLeaf(workspace.rootSplit);
    await left.openFile(file, { active: false, state: { mode: "source", source: true } });
    const right = workspace.createLeafBySplit(left, "vertical");
    await right.openFile(file, { active: true, state: { mode: "preview", source: false } });
  }, path);
  await stage.hand.until("the chart", () => document.querySelector(".markdown-preview-view .orbit-trend-chart"));
  await stage.still();
  await stage.hand.until("footnote below the data table", () => !!document.querySelector(".markdown-preview-view .footnotes li"));
  const foot = await stage.rect(".markdown-preview-view .footnotes li");
  const height = await stage.clear(INNER, foot.y + foot.height + 24);
  await stage.size(INNER, height);
  const last = await stage.rect(".markdown-preview-view .footnotes li");
  if (last.y + last.height > height) throw new Error("footnote outside the note");
  await stage.shot("writing-note", { x: 0, y: 0, width: INNER, height });
}
