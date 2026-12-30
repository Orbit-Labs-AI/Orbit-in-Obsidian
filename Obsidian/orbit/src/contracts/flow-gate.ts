import { contract } from "../kernel/index.ts";
import { flowActions, flowBindings, flowExceptions, flowRules, flowTemplates } from "./flow.ts";

export const flowGateModule = contract({
  id: "flow-gate",
  fixed: true,
  guards: true,
  name: { zh: "项目关口守卫", en: "Project gate guard" },
  what: {
    zh: "即使流程界面被停用，也让已绑定模板的项目守住任务完成、项目结束和笔记发布。",
    en: "Keeps task completion, project close and note publishing guarded on projects bound to a template, even when the flow interface is switched off.",
  },
  reads: [flowActions, flowBindings, flowExceptions, flowRules, flowTemplates],
});
