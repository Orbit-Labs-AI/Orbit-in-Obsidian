import { day, item, places, Stand, type Place } from "./stand.ts";

/** The vault after half a year: two languages side by side, long names, four projects, and more than thirty things in every state. */
export class Full extends Stand {
  override async fill() {
    const paper = await super.fill();
    const project = async (name: string) => (await this.call("project.create", { name })).project as string, task = async (title: string, more: object = {}) => (await this.call("task.create", { title, ...more })).tasks[0] as string;
    const tower = await project("沿海鸟类迁徙雷达站搬迁与重新标定（2026 年春季）"), grant = await project("Wetland restoration grant, second application");
    const move = await task("把观测塔上的旧雷达拆下来，登记编号后运到新址，并在四月候鸟到达之前完成重新标定", { project: tower, due: day(9), priority: "urgent", status: "in-progress", tags: ["fieldwork", "雷达"] });
    this.keys.set("long", move);
    for (const [title, more] of [
      ["联系吊车公司，确认风速低于每秒八米的日子", { due: day(1), priority: "high" }], ["Pack the magnetron separately and photograph the serial number", { due: day(2) }], ["登记 14 个部件的编号", {}], ["把新址的地基高程再测一次", { due: day(-3), priority: "high" }],
    ] as const) await task(title, { parent: move, ...more });
    const text = await task("Rewrite the summary so that a reader who has never seen a salt marsh understands in two sentences why the tide gate has to go", { project: grant, due: day(0), priority: "high", status: "in-progress" });
    await task("Ask Margarethe Oberhuber-Vandenberghe for the signed letter of support", { project: grant, due: day(2), prerequisites: [text] });
    await task("预算表按新的差旅标准重算", { project: grant, due: day(4), priority: "high" });
    await task("Collect the three quotations for the excavator", { project: grant, due: day(6) });
    await task("Upload everything to the portal", { project: grant, due: day(8), priority: "urgent", prerequisites: [text] });
    await task("新址供电方案评审", { project: tower, due: day(5) });
    await task("Calibrate against the 2025 baseline", { project: tower, due: day(14), prerequisites: [move] });
    await task("写一页给村民看的说明：雷达不影响手机和电视", { project: tower, due: day(7) });
    await task("取消旧址的网络套餐", { project: tower, due: day(30), priority: "low", status: "backlog" });
    for (const [title, more] of [
      ["回复自然博物馆关于标本借用的邮件", { due: day(0) }], ["Renew the boat licence", { due: day(-6), priority: "urgent" }], ["给望远镜换防潮剂", {}], ["把去年的 1,200 张照片按物种分好文件夹", { status: "backlog", priority: "low" }],
      ["Read: Studds et al. 2017, rapid population decline in migratory shorebirds", { status: "backlog" }], ["整理野外记录本", { due: day(3) }], ["Buy waterproof labels", { due: day(1) }],
    ] as const) await task(title, more);
    for (const title of ["校对第一篇：鸥与燕鸥", "Order the map base layers", "和印刷厂确认开本", "选出封面候选照片"]) { const done = await task(title, { due: day(-2) }); await this.call("task.finish", { tasks: [done] }, (await this.call("task.get", { task: done })).revision); }
    for (const [item, text] of [["plates", "第 12 张的潮位和日志对不上，我先按日志写。"], ["plates", "Spoon-billed sandpiper: the bill in plate 7 is cropped, is there a second frame?"], ["long", "吊车公司说周四风小。"]] as const) await this.call("comment.create", { on: { item: this.keys.get(item)! }, text });
    for (const [question, options] of [["Do we publish the raw radar data under an open licence?", ["CC BY 4.0", "Only on request", "Not before the paper is out"]], ["新址的围栏用木桩还是镀锌钢管？后者贵两倍，但十年不用换", ["木桩", "镀锌钢管"]]] as const) await this.call("decision.create", { question, closes: day(11), options: options.map(words => ({ words })) });
    return paper;
  }
}

export const allPlaces: readonly Place[] = [...places, item("long", "work")];
export const windows = { desk: [1280, 800], tablet: [768, 1024], phone: [360, 780] } as const;
