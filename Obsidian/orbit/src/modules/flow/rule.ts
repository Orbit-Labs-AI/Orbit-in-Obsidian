import { ruleWhens, setRule, type RuleWhen } from "../../contracts/flow.ts";
import { projects, type Project } from "../../contracts/project.ts";
import type { Draw } from "../../kernel/index.ts";
import { asWritten, Button, h, mount, pair, Picker, SettingIntro, SettingSheet, state, TextField, WritingField } from "../../ui/index.ts";
import { dateAndTime, manages, submission } from "./forms.ts";

export const drawRule: Draw = (screen, stay) => {
  mount(screen, stay, ({ ground, life }) => {
    const submit = submission(ground);
    const eligible = (row: Project) => !row.archived && manages(stay, row);
    const choices = state([...stay.all(projects)].filter(eligible));
    const project = state<string>(choices.peek().length === 1 ? choices.peek()[0]!.key : "");
    const when = state("task-created"), title = state(""), words = state("");
    const reminder = dateAndTime(stay, ["提醒时间（可选）", "Reminder (optional)"]);
    life.own(stay.live(projects, {}, rows => { choices.value = rows.filter(eligible); }));
    life.own(stay.rights(() => { choices.value = [...stay.all(projects)].filter(eligible); }));
    return () => {
      const row = choices.value.find(one => one.key === project.value), deadline = reminder.value();
      const blocked = !row ? ["请选择一个项目。", "Choose a project."] as const
        : !title.value.trim() || !words.value.trim() ? ["请填写消息标题和内容。", "Enter a title and a message."] as const
        : deadline && Date.parse(deadline) <= stay.now() ? ["请选择未来的提醒时间。", "Choose a future reminder."] as const : undefined;
      return h(SettingSheet, {
        act: h(Button, { label: ["创建规则", "Create rule"], tone: "main", blocked,
          onPress: ({ event }) => row && submit.run(() => stay.call(setRule, {
            project: row.key, when: when.peek() as RuleWhen, action: "post", title: title.peek().trim(), words: words.peek().trim(),
            ...deadline && { deadline },
          }, { press: screen.pressed(event) }), () => screen.close()),
        }),
      },
      h(Picker, { label: ["项目", "Project"], value: project, searchable: true, options: choices.value.map(one => ({ id: one.key, label: asWritten(one.name) })) }),
      h(Picker, { label: ["触发事件", "Event"], value: when, options: Object.entries(ruleWhens).map(([id, label]) => ({ id, label: pair(label) })) }),
      h(TextField, { label: ["消息标题", "Message title"], value: title }),
      h(WritingField, { label: ["消息内容", "Message"], value: words }),
      reminder.draw(),
      h(SettingIntro, { text: ["每个事件只发一条消息。提醒不会代替批准。", "Each event posts one message. A reminder never grants approval."] }),
      submit.alert());
    };
  });
};
