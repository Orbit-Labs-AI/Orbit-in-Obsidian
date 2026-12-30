import type { Files, Language, Stage } from "./kit.ts";

/** A small group looks after an intertidal station and has to finish the autumn report. Three transects, two rounds, one gale in between; every figure in the pictures comes from here.
 *  B2 has ten quadrats on the low shore (588, then 308 mussels per m²) and ten on the upper shore (236, then 228), so its mean goes from 412 to 268. */
export const TODAY = "2026-11-18T10:24:00";

const words = (language: Language) => <T>(zh: T, en: T): T => language === "zh" ? zh : en;

export const people = (language: Language) => {
  const say = words(language);
  return { qing: say("林青", "Qing Lin"), yining: say("沈以宁", "Yining Shen"), mu: say("周沐", "Mu Zhou") } as const;
};
export type Who = keyof ReturnType<typeof people>;

export const paths = (language: Language) => {
  const say = words(language), home = say("秋季调查", "Autumn survey"), log = home + say("/现场记录/", "/Field log/"), methods = home + say("/方法/", "/Methods/");
  return {
    home,
    report: home + say("/秋季报告 2026.md", "/Autumn report 2026.md"),
    first: log + say("2026-10-12 首轮.md", "2026-10-12 First round.md"),
    gale: log + say("2026-10-28 B2 大风后.md", "2026-10-28 Gale damage.md"),
    second: log + say("2026-11-11 B2 复测.md", "2026-11-11 Second round.md"),
    counting: methods + say("样方怎么数.md", "Counting quadrats.md"),
    probe: methods + say("探头校准.md", "Probe calibration.md"),
  } as const;
};

const page = (...lines: readonly string[]) => lines.join("\n\n") + "\n";

export const passages = (language: Language) => {
  const say = words(language);
  return {
    low: say("减少几乎都在低潮线", "Nearly all of the loss is on the low shore"),
    density: say("平均密度从 10 月的每平方米 412 个降到 11 月的 268 个", "Mean density fell from 412 per m² in October to 268 in November"),
    error: say("在两遍计数允许的 5% 之内", "within the 5% we allow between two counts"),
  } as const;
};

/** The report as it stood on 13 November, when 林青 approved it. */
export function earlier(language: Language): string {
  const say = words(language), now = notes(language)[paths(language).report]!;
  const changed: readonly (readonly [string, string])[] = say([
    ["，减少 35%。减少几乎都在低潮线：那里的 10 个样方从 588 个降到 308 个，高潮位的 10 个只从 236 个降到 228 个。", "，减少约三分之一。"], ["在两遍计数允许的 5% 之内", "变化不大"],
  ], [
    [", a loss of 35%. Nearly all of the loss is on the low shore: ten quadrats there went from 588 to 308, while the ten on the upper shore only went from 236 to 228.", ", a loss of about a third."], ["within the 5% we allow between two counts", "hardly a change"],
  ]);
  return changed.reduce((text, [is, was]) => {
    if (!text.includes(is)) throw new Error("the report no longer says: " + is);
    return text.replace(is, was);
  }, now);
}

export function notes(language: Language): Readonly<Record<string, string>> {
  const say = words(language), at = paths(language), cut = passages(language);
  return {
    [at.report]: page(
      say("10 月 11–13 日和 11 月 10–12 日各测一轮，都赶在大潮的低潮前后。每轮 48 个样方：A1 泥滩 16 个，B2 岩礁 20 个，C3 牡蛎礁 12 个。",
        "Two rounds, 11–13 October and 10–12 November, both around low water on spring tides. Each round has 48 quadrats: 16 on the A1 mudflat, 20 on the B2 reef and 12 on the C3 oyster bed."),
      say("## B2 岩礁的贻贝", "## Mussels on the B2 reef"),
      say(`${cut.density}，减少 35%。${cut.low}：那里的 10 个样方从 588 个降到 308 个，高潮位的 10 个只从 236 个降到 228 个。`,
        `${cut.density}, a loss of 35%. ${cut.low}: ten quadrats there went from 588 to 308, while the ten on the upper shore only went from 236 to 228.`),
      say(`C3 牡蛎礁同期从 187 个降到 180 个，${cut.error}。`, `Over the same weeks C3 went from 187 to 180, which is ${cut.error}.`),
      say("## 物种数", "## Species found"),
      say("| 断面 | 10 月 | 11 月 |\n| --- | ---: | ---: |\n| A1 泥滩 | 24 | 23 |\n| B2 岩礁 | 37 | 31 |\n| C3 牡蛎礁 | 31 | 30 |",
        "| Transect | October | November |\n| --- | ---: | ---: |\n| A1 mudflat | 24 | 23 |\n| B2 reef | 37 | 31 |\n| C3 oyster bed | 31 | 30 |"),
      say("## 还要做的", "## Still to do"),
      say("- 重数 B2 低潮线上有空斑的 7 个样方\n- 画出 8 月到 11 月的密度变化", "- Recount the seven quadrats with bare patches on the B2 low shore\n- Draw the density from August to November"),
    ),
    [at.first]: page(
      say("大潮第二天，最低潮高 0.3 米。B2 的 20 个样方在 80 分钟内数完，每个数两遍。", "Second day of the spring tide, lowest water 0.3 m. All 20 quadrats on B2 were counted twice within 80 minutes."),
      say("- 低潮线平均每平方米 588 个贻贝，高潮位 236 个。\n- 荔枝螺每平方米 5 个。\n- 水温 21.4 °C，盐度 28.9。", "- Mussels: 588 per m² on the low shore, 236 on the upper shore.\n- Whelks: 5 per m².\n- Water 21.4 °C, salinity 28.9."),
    ),
    [at.gale]: page(
      say("26 日夜里起东北风 9 级，27 日傍晚才减弱。站上的测波仪最高记到 3.1 米。", "North-easterly gale, force 9, from the night of the 26th until the evening of the 27th. The wave gauge at the station recorded up to 3.1 m."),
      say("16:40 退潮后上礁。低潮线的贻贝成片剥落，足丝还留在石头上，最大一块空斑约 40 × 30 厘米。高潮位看不出变化。", "On the reef at 16:40, after the tide had gone out. On the low shore the mussels have come off in sheets and their threads are still on the rock. The largest bare patch is about 40 × 30 cm. No change to be seen on the upper shore."),
      say("时间不够，没有数样方，只拍了 17 张照片。", "Not enough time to count quadrats. 17 photographs taken."),
    ),
    [at.second]: page(
      say("潮高 0.4 米时开始，20 个样方在 85 分钟内数完，每个数两遍。", "Started at 0.4 m. All 20 quadrats counted twice within 85 minutes."),
      say("- 低潮线的 10 个样方有 7 个出现空斑，边缘整齐，没有新附着的小贻贝。\n- 荔枝螺每平方米 4 个，10 月是 5 个，不像是被吃掉的。\n- 水温 17.8 °C，盐度 29.6。",
        "- Seven of the ten quadrats on the low shore have bare patches with clean edges and no young mussels in them.\n- Whelks: 4 per m², 5 in October. It does not look as if the mussels were eaten.\n- Water 17.8 °C, salinity 29.6."),
    ),
    [at.counting]: page(
      say("每个样方 50 × 50 厘米，同一个人数两遍。两遍相差超过 5%，换一个人再数。", "A quadrat is 50 × 50 cm. One person counts it twice. If the two counts differ by more than 5%, somebody else counts it again."),
      say("离群的读数保留原值，把复测写在旁边。", "Outliers keep their first reading. The recount is written beside it."),
    ),
    [at.probe]: page(
      say("每轮下水前用 35.0 的标准海水校准盐度探头，读数相差超过 0.2 就换电极。", "Before each round the salinity probe is checked in standard seawater of 35.0. If it reads more than 0.2 off, the electrode is replaced."),
    ),
  };
}

/** The vault of the group before anybody has opened it with Orbit. */
const FIRST_DAY = "2026-10-09T09:00:00";
const shared = (language: Language) => ({ ...notes(language), "Collaboration/team/marker.json": "{}" });

export type Team = Readonly<Record<Who, string>>;

/** The group is together in a vault that has their notes and nothing else yet, in the look of Orbit. */
export async function gather(stage: Stage): Promise<Team> {
  await stage.begin(FIRST_DAY, shared(stage.language));
  const team = await join(stage);
  await stage.call("ui.set-look", { look: "orbit" });
  await stage.call("config.update", { for: "device", set: { "system.module-guides": false } });
  await stage.bare();
  return team;
}

/** The same story with one person, for what only he and his AlphainO see. */
export async function alone(stage: Stage): Promise<void> {
  await stage.begin(FIRST_DAY, notes(stage.language));
  await stage.call("ui.set-look", { look: "orbit" });
  await stage.call("config.update", { for: "device", set: { "system.module-guides": false } });
  await stage.bare();
  await stage.at(TODAY);
}

/** Three people join one after the other, each on a device of their own, and in the end 林青 sits there again. He has started the team, 沈以宁 keeps its rules with him, and there are three groups. Each has checked the devices of the others, because Orbit takes over what they write only then. Gives back who they are in the records. */
export async function join(stage: Stage): Promise<Team> {
  const names = people(stage.language), team: Partial<Record<Who, string>> = {};
  const check = async () => {
    for (const { source, is, person, stoppedBy } of await stage.call("identity.list-devices", {})) if (is === "waiting") await stage.call("identity.trust-device", { key: source, seen: stoppedBy, ...person && { person } });
    await stage.still();
  };
  for (const who of ["qing", "yining", "mu"] as const) {
    await stage.as(who);
    await stage.call("identity.join", { name: names[who] });
    if (who === "qing") await stage.found(stage.say("私人", "Private"));
    team[who] = (await stage.call("identity.get")).person;
    await check();
  }
  for (const who of ["yining", "qing"] as const) { await stage.as(who); await check(); }
  const { qing, yining, mu } = team as Team, tell = stage.say.bind(stage);
  await stage.call("guard.hand-over-maintainers", { add: [yining] });
  for (const [name, members] of [[tell("上礁组", "Field crew"), [yining, mu]], [tell("写作组", "Manuscript team"), [qing, mu]], [tell("图像组", "Photo keepers"), [qing, yining]]] as const) await stage.call("identity.create-group", { name, members });
  return { qing, yining, mu };
}

interface Work {
  readonly project: string;
  /** What everything else leads to: the report goes out on 27 November. */
  readonly goal: string;
  readonly recount: string;
  readonly chart: string;
}

/** What is still to be done before the report goes out, and what is done already. Without a team nobody is named, except AlphainO. */
export async function work(stage: Stage, team?: Team, view: "board" | "calendar" = "board"): Promise<Work> {
  const label = (zh: string, en: string, shortZh: string, shortEn: string) => view === "calendar" ? stage.say(shortZh, shortEn) : stage.say(zh, en);
  const at = paths(stage.language), tell = stage.say.bind(stage);
  const by = (who: Who) => team ? { assignees: [{ to: "person", person: team[who] }] } : {}, create = async (input: object): Promise<string[]> => (await stage.call("task.create", input)).tasks, task = async (input: object) => (await create(input))[0]!;
  const finish = async (key: string) => stage.call("task.finish", { tasks: [key] }, (await stage.call("task.get", { task: key })).revision);
  await stage.at("2026-10-09T10:10:00");
  const { project } = await stage.call("project.create", { name: label("秋季报告", "Autumn report", "秋测", "Fall"), about: tell("两轮调查的结果，11 月 27 日前交给保护区。", "Both rounds, due at the reserve office on 27 November."), folders: [at.home] });
  const finished = async (title: string, who: Who, due: string, done: string) => {
    const key = await task({ title, project, ...by(who), due });
    await stage.at(done);
    await finish(key);
  };
  for (const [title, who, day, hour] of [
    [tell("查 10 月的潮汐表", "Look up the October tides"), "mu", "2026-10-09", "15:20"], [tell("准备 48 个样方框", "Prepare 48 quadrat frames"), "yining", "2026-10-10", "16:05"],
    [tell("测完 A1", "Survey A1"), "yining", "2026-10-11", "17:10"], [tell("测完 B2", "Survey B2"), "yining", "2026-10-12", "18:00"], [tell("测完 C3", "Survey C3"), "mu", "2026-10-13", "18:35"],
    [tell("录入 10 月的样方", "Enter the October counts"), "mu", "2026-10-15", "17:20"], [tell("整理 10 月的照片", "Sort the October photographs"), "qing", "2026-10-19", "11:40"],
    [label("大风后巡查 B2", "Check B2 after the gale", "巡礁", "Reef"), "yining", "2026-10-28", "18:05"], [label("整理大风后的 17 张照片", "Sort the 17 photographs of the gale", "照片", "Photos"), "qing", "2026-10-30", "10:15"],
    [label("查 11 月的潮汐表", "Look up the November tides", "查潮汐", "Tides"), "mu", "2026-11-04", "09:30"], [label("校准盐度探头", "Check the salinity probe", "校准", "Probe"), "mu", "2026-11-09", "11:30"],
    [label("复测 A1", "Survey A1 again", "测 A1", "A1"), "yining", "2026-11-10", "17:25"], [label("复测 B2", "Survey B2 again", "测 B2", "B2"), "yining", "2026-11-11", "18:10"], [label("复测 C3", "Survey C3 again", "测 C3", "C3"), "mu", "2026-11-12", "18:40"],
    [label("录入 11 月的样方", "Enter the November counts", "录数据", "Counts"), "mu", "2026-11-13", "16:45"],
  ] as const) await finished(title, who, day, `${day}T${hour}:00`);
  await stage.at("2026-11-16T09:30:00");
  const files = [(await stage.call("document.ensure-key", { path: at.second })).file];
  const [recount, found, counted, numbered] = await create({ title: label("重数 B2 的 7 个样方", "Recount B2 quadrats", "重数", "Count"), project, ...by("yining"), due: "2026-11-19", priority: "high", files,
    description: tell("低潮线有 7 个样方出现成片空斑。用 11 月 11 日的照片再数一遍，和现场的两遍计数比较。相差超过 5% 的，请周沐再数。", "Seven quadrats on the low shore have large bare patches. Count them again from the photographs of 11 November and compare. If a count differs by more than 5%, Mu counts it again."),
    subtasks: [{ title: tell("10 月照片", "Oct photos") }, { title: tell("重数 11 月", "Nov tally") }, { title: tell("对编号", "Plot IDs") }] });
  const tests = [
    { title: label("核对水样", "Test water", "水样", "Water"), due: "2026-11-24", who: "mu" },
    { title: label("写方法", "Methods", "写方法", "Draft"), due: "2026-11-23", who: "qing" },
  ] as const;
  const checks: string[] = [];
  for (const { title } of tests) checks.push(await task({ title, project, estimate: 1 }));
  // The graph breaks ties between parallel branches by record key, which differs between the two vaults.
  checks.sort();
  for (const [index, { title, due, who }] of tests.entries()) {
    const tasks = [checks[index]!];
    await stage.call("task.update", { tasks, set: { title, due } });
    if (team) await stage.call("task.assign", { tasks, add: [{ to: "person", person: team[who] }] });
  }
  const water = checks[0]!, methods = checks[1]!;
  const chart = await task({ title: label("画密度图", "Plot B2", "密度图", "Chart"), project, ...by("mu"), due: "2026-11-20", estimate: 1, prerequisites: [recount!] });
  const goal = await task({ title: label("交秋季报告", "Submit the report", "交报告", "Report"), project, ...by("qing"), due: "2026-11-27", priority: "high", prerequisites: [chart, water, methods] });
  const me = await stage.hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.me as string);
  const merge = await task({ title: label("合并两轮的样方表", "Merge both tables", "合表", "Merge"), project, assignees: [{ to: "agent", person: me, agent: "alphaino" }], due: "2026-11-18" });
  await task({ title: label("订冬季补测的船", "Book the boat", "订船", "Boat"), ...by("qing"), due: "2026-11-25" });
  const battery = await task({ title: label("修 C3 水位计", "Fix C3 gauge", "修仪表", "Gauge"), ...by("yining"), due: "2026-11-26" });
  await task({ title: tell("申请采样许可", "Get a permit"), ...by("qing"), status: "backlog", due: null });
  await stage.at("2026-11-17T10:15:00");
  await stage.call("task.update", { tasks: [recount, counted, water, battery], status: "in-progress" });
  await finish(found!);
  await finish(numbered!);
  await stage.at("2026-11-18T09:40:00");
  await stage.agent("task.submit", { tasks: [merge], report: tell("两张表已合并，48 个样方都对得上。", "Both tables are merged. All 48 quadrats match.") }, (await stage.call("task.get", { task: merge })).revision);
  await stage.at(TODAY);
  return { project, goal, recount: recount!, chart };
}

/** What the others have written beside the report. 沈以宁 wants to count again, 周沐 has checked a percentage. */
export async function talk(stage: Stage): Promise<{ readonly recount: string; readonly share: string }> {
  const { say } = stage, tell = say.bind(stage), at = paths(stage.language), cut = passages(stage.language);
  await stage.as("yining");
  await stage.at("2026-11-17T16:20:00");
  const { thread: recount } = await stage.call("comment.create", { on: { passages: [await stage.passage(at.report, cut.low)] }, text: tell("明天我用照片再数一遍这 7 个样方。", "I’ll recount the seven from the photos tomorrow.") });
  await stage.as("mu");
  await stage.at("2026-11-17T18:40:00");
  const { thread: share } = await stage.call("comment.create", { on: { passages: [await stage.passage(at.report, cut.error)] }, text: tell("187 到 180 是 3.7%，写成“没有明显变化”更清楚。", "187 to 180 is 3.7%. “No clear change” would be easier to read.") });
  await stage.as("qing");
  await stage.at("2026-11-18T08:55:00");
  await stage.call("comment.reply", { thread: recount, text: tell("好，密度图也等你的结果再画。", "Fine. The density chart can wait for your result as well.") });
  await stage.at(TODAY);
  return { recount, share };
}

/** A question for all three; the two others have voted. */
export async function question(stage: Stage, team: Team): Promise<string> {
  const { say } = stage, tell = say.bind(stage);
  await stage.as("qing");
  await stage.at("2026-11-17T09:05:00");
  const { decisions: [decision] } = await stage.call("decision.create", {
    question: tell("B2 要设永久样方吗？", "Fixed quadrats on B2?"),
    background: tell("10 月和 11 月的样方不在同一位置。低潮线的下降里有多少来自换点，现在说不清。", "The quadrats of October and November were not in the same spots, so we cannot say how much of the loss comes from moving them."),
    options: [
      { words: tell("设 10 个永久样方", "Mark ten permanent quadrats"), for: [tell("每月数同一块石头，前后可以直接比较", "Same rock each month, counts compare")], against: [tell("打孔要用掉两次低潮", "Drilling takes two low tides")] },
      { words: tell("每轮随机选 10 个", "Choose ten at random each round"), for: [tell("不用打孔，也不会总踩同一处", "No drilling, no spot trampled each time")], against: [tell("空斑多的月份，数字会偏", "Many bare patches skew the figure")] },
      { words: tell("两种都做", "Do both"), for: [tell("能看出换点带来多少差别", "Shows what moving the spots does")], against: [tell("每轮要多用一次低潮", "One more low tide in every round")] },
    ],
    voters: [team.qing, team.yining, team.mu], quorum: 2,
  });
  const seen = async () => stage.call("decision.get", { decision });
  await stage.call("decision.start", { decision, closes: "2026-11-20" }, (await seen()).revision);
  for (const [who, moment] of [["yining", "2026-11-17T16:30:00"], ["mu", "2026-11-17T18:45:00"]] as const) {
    await stage.as(who);
    await stage.at(moment);
    const { wording, options, revision } = await seen();
    await stage.call("decision.vote", { decision, wording, options: [options[who === "yining" ? 0 : 1].id] }, revision);
  }
  await stage.as("qing");
  await stage.at(TODAY);
  return decision;
}

/** A question that was settled after the gale, with the reason beside it. */
export async function settled(stage: Stage): Promise<string> {
  const tell = stage.say.bind(stage);
  await stage.at("2026-10-29T09:20:00");
  const { decisions: [decision] } = await stage.call("decision.create", {
    question: tell("大风后要不要提前复测 B2？", "Do we survey B2 earlier because of the gale?"),
    background: tell("28 日看到低潮线的贻贝成片剥落。第二轮原定 11 月 10 日开始，那时空斑里可能已经有小贻贝附着，看不清掉了多少。", "On the 28th the mussels on the low shore had come off in sheets. The second round was planned from 10 November. By then young mussels may have settled in the patches and hide the loss."),
    options: [
      { words: tell("按原计划，11 月 10 日开始", "Keep to the plan, from 10 November"), for: [tell("大潮，低潮线露得出来", "Spring tide, so the low shore is exposed")], against: [tell("还要等 12 天", "Twelve more days to wait")] },
      { words: tell("11 月 3 日先测 B2", "Survey B2 on 3 November"), for: [tell("离大风更近", "Closer to the gale")], against: [tell("小潮，低潮线在水下", "Neap tide, so the low shore stays under water")] },
      { words: tell("两个日期都测", "Survey on both dates"), for: [tell("能看出空斑后来有没有变大", "Shows whether the patches grew afterwards")], against: [tell("人手只够测一轮", "We only have the people for one round")] },
    ],
  });
  await stage.at("2026-10-29T14:30:00");
  const { wording, options, revision } = await stage.call("decision.get", { decision });
  await stage.call("decision.conclude", { decision, wording, review: revision, outcome: [options[0].id], reason: tell("小潮时低潮线数不全。28 日的 17 张照片已经留下证据，等到大潮再测。", "On a neap tide the low shore cannot be counted. The 17 photographs of the 28th keep the evidence, so we wait for the spring tide.") }, revision);
  await stage.at(TODAY);
  return decision;
}

export const asks = (language: Language) => words(language)("B2 的贻贝为什么少了？", "B2: why the drop?");
export function answer(language: Language): string {
  const say = words(language), at = paths(language), link = (path: string) => "[[" + path.replace(/\.md$/, "") + "|" + path.split("/").at(-1)!.replace(/\.md$/, "") + "]]";
  return say(
    `**最可能是 10 月 26–27 日的大风。**

- 28 日上礁时，低潮线的贻贝成片剥落，足丝还留在石头上。见 ${link(at.gale)}
- 11 月 11 日，低潮线的 10 个样方有 7 个出现空斑。荔枝螺每平方米 4 个，10 月是 5 个，不像是被吃掉的。见 ${link(at.second)}

**还不能写成定论。**10 月 13 日到 11 月 10 日之间没有数过样方，只有 28 日拍的 17 张照片。\n\n**建议写进报告：**B2 低潮线每平方米的贻贝从 588 个降到 308 个，高潮位从 236 个降到 228 个。这个差别与大风后在低潮线看到的剥落相符。`,
    `**Most likely the gale of 26–27 October.**

- On the 28th the low-shore mussels had come off in sheets. See ${link(at.gale)}
- On 11 November seven of ten quadrats there had bare patches. Whelks: 4 per m², after 5 in October, so hardly eaten. See ${link(at.second)}

**Not proven yet.** No counts between 13 October and 10 November. We have only the 17 photographs from the 28th.\n\n**For the report:** At B2, mussel density fell from 588 to 308 per m² on the low shore and from 236 to 228 on the upper shore. The contrast fits the loss we saw after the gale.`);
}

function soloNotes(language: Language, extra: Files = {}): Files {
  const base = { ...notes(language) };
  const at = paths(language);
  const zh = language === "zh";
  base[at.gale] = zh
    ? [
        "26 日夜里起暴雨配东北风 9 级，27 日傍晚才减弱。站上的测波仪最高记到 3.1 米。",
        "16:40 退潮后上礁。低潮线的贻贝成片剥落，足丝还留在石头上，最大一块空斑约 40 × 30 厘米。高潮位看不出变化。",
        "时间不够，没有数样方，只拍了 17 张照片。",
      ].join("\n\n") + "\n"
    : [
        "Heavy rain and a force-9 north-easterly gale from the night of the 26th until the evening of the 27th. The wave gauge at the station recorded up to 3.1 m.",
        "On the reef at 16:40, after the tide had gone out. On the low shore the mussels have come off in sheets and their threads are still on the rock. The largest bare patch is about 40 × 30 cm. No change to be seen on the upper shore.",
        "Not enough time to count quadrats. 17 photographs taken.",
      ].join("\n\n") + "\n";
  return { ...base, ...extra };
}

export async function gatherSolo(stage: Stage, extra: Files = {}): Promise<void> {
  await stage.begin(FIRST_DAY, soloNotes(stage.language, extra));
  await stage.call("ui.set-look", { look: "orbit" });
  await stage.call("config.update", { for: "device", set: { "system.module-guides": false } });
  await stage.bare();
  await stage.at(TODAY);
  await stage.still();
}
