import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openChrome } from "../kit/chrome.ts";
import { serve } from "../kit/serve.ts";

const [out, themes = "orbit-light,moonstone-light", lang = "zh"] = process.argv.slice(2) as [string, string?, string?];
mkdirSync(out, { recursive: true });
const files = await serve(), chrome = await openChrome();
const day = (n: number) => { const at = new Date(); at.setDate(at.getDate() + n); return at.toLocaleDateString("sv"); };
const say = (zh: string, en: string) => lang === "zh" ? zh : en;
declare const detail: any;
await Promise.all(themes.split(",").flatMap(theme => [[1100, 800, false], [390, 844, true]].map(async ([width, height, touch]) => {
  const screen = await chrome.page(`${files.url}/test/modules/detail/page/index.html?lang=${lang}&theme=${theme}`);
  await screen.size(width as number, height as number, touch as boolean);
  for (let turn = 0; turn < 100 && !await screen.run(() => "detail" in window); turn += 1) await new Promise(done => setTimeout(done, 50));
  const made = await screen.run(async (texts: Record<string, string>, days: string[]) => {
    const project = await detail.project(texts.project), make = async (input: object) => (await detail.make(input))[0];
    const book = await make({ title: texts.book, project, due: days[2] });
    const plates = await make({ title: texts.plates, project, parent: book, due: days[0], priority: "high", status: "in-progress", description: texts.text, tags: [texts.tag] });
    await make({ title: texts.captions, parent: plates }); await make({ title: texts.dates, parent: plates });
    const done = await make({ title: texts.scale, parent: plates });
    const index = await make({ title: texts.index, project, due: days[1], prerequisites: [plates] });
    const plain = await make({ title: texts.plain });
    return { book, plates, index, plain, done };
  }, { project: say("春季观鸟手册", "Spring bird guide"), book: say("春季观鸟手册付印", "Spring bird guide goes to print"), plates: say("整理第三篇：鸻鹬类冬季羽衣辨识", "Sort chapter three: waders in winter plumage"), tag: say("图版", "plates"),
    text: say("把 36 张实拍图按换羽阶段排好，每张注明日期、地点和潮位。\n\n- 勺嘴鹬与红颈滨鹬放在同一页对照\n- 比例尺统一为 2 厘米", "Put the 36 photographs in the order of the moult, each with its date, place and tide.\n\n- Spoon-billed sandpiper and red-necked stint on one page\n- One scale of 2 cm for all"),
    captions: say("写勺嘴鹬的图注", "Write the captions for the spoon-billed sandpiper"), dates: say("补上三张照片的拍摄日期", "Add the dates of three photographs"), scale: say("核对 36 张照片的比例尺", "Check the scale on 36 photographs"), index: say("编物种索引", "Make the index of species"), plain: say("清洗滤膜支架", "Clean the filter holder") }, [day(3), day(12), day(24)]);
  for (const name of ["plates", "index", "plain"] as const) {
    await screen.run(async (key: string) => { await detail.open(key); }, (made as any)[name]);
    await screen.rest(350);
    const { data } = await screen.send("Page.captureScreenshot", { format: "png" }) as { data: string };
    writeFileSync(join(out, `${lang}-${theme}-${width}-${name}.png`), Buffer.from(data, "base64"));
    await screen.key("Escape");
    await screen.rest(150);
  }
  const errors = await screen.run(() => detail.errors as string[]);
  if (errors.length) console.log(theme, width, errors.slice(0, 3).join("\n").slice(0, 900));
  await screen.close();
})));
await chrome.close(); files.close();
