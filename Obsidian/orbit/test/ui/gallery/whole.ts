import { Button, EditableWord, ItemLink, StateMark, Toolbar, asWritten, component, h, mount, sentence, state, type Host, type Option } from "../../../src/ui/index.ts";

const people: readonly Option[] = [
  { id: "yining", label: asWritten("沈以宁") },
  { id: "marta", label: asWritten("Marta Okafor") },
  { id: "muyuan", label: asWritten("周牧远"), blocked: ["1月4日前不在", "Away until 4 Jan"] },
];
const statuses = [
  { id: "todo", label: ["待处理", "Planned"] },
  { id: "in-progress", label: ["进行中", "In progress"] },
  { id: "in-review", label: ["待验收", "To accept"] },
] as const satisfies readonly Option[];

const TaskHead = component({
  id: "example-task-head",
  name: ["任务的开头", "Head of a task"],
  purpose: ["说明谁在做、做到哪一步。", "Says who does it and how far it is."],
  role: "group", props: {}, words: {}, keys: [], states: {},
}, () => {
  const who = state("yining"), status = state("in-progress"), follows = state(false);
  return () => [
    sentence(["{who}负责，{status}，写在{note}里。", "{who} is the assignee; {status}, written in {note}."], {
      who: h(EditableWord, { name: ["负责人", "Assignee"], change: { options: people, value: who } }),
      status: h(EditableWord, {
        name: ["状态", "Status"], change: { options: statuses, value: status },
        sign: h(StateMark, { state: statuses.find(one => one.id === status.value)!.id, words: "none" }),
      }),
      note: h(ItemLink, { title: "第三章 鸻鹬类", to: "note", onOpen: beside => console.log("open the note", { beside }) }),
    }),
    h(Toolbar, {
      label: ["任务的操作", "Actions of the task"], edge: "start",
      actions: [
        { id: "follow", icon: "bell", label: ["关注", "Follow"], pressed: follows.value, onPress: () => { follows.value = !follows.peek(); } },
        { id: "archive", icon: "archive", label: ["归档", "Archive"], tone: "danger", blocked: status.value === "in-review" ? undefined : ["验收后才能归档", "Only after it was accepted"], onPress: () => console.log("archive it") },
      ],
    }),
    h(Button, {
      label: ["提交验收", "Hand in"], tone: "main",
      blocked: status.value === "in-review" ? ["已经提交了", "It is handed in already"] : undefined,
      onPress: () => { status.value = "in-review"; },
    }),
  ];
});

export const open = (host: Host, place: HTMLElement) => mount(host, place, () => h(TaskHead, {}));
