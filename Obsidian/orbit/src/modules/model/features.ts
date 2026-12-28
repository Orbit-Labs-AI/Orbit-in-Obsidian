import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"model.account-in-use","zh":"选择由哪个账号付费","en":"Choose which account pays","what":"One account is in use at each provider on each device, always by a person's own choice; another never steps in by itself."},
  {"id":"model.choose","zh":"选择回答用的模型","en":"Choose the model that answers","what":"Choose the model and one of the thinking levels it offers; a level it lacks is refused, never replaced."},
  {"id":"model.cost-limit","zh":"限制每月费用","en":"Limit the cost of a month","what":"By Orbit's estimate; when the limit is reached, or what was used can't be counted, nothing is released."},
  {"id":"model.disclosure","zh":"同意之后才发送内容","en":"Agree before text is sent","what":"The words say who receives what, who pays and at which price. Another recipient, address, key, model or price asks again before anything goes there."},
  {"id":"model.longest-answer","zh":"限制一次回答的长度","en":"Limit the length of one answer","what":"A limit in tokens for the answer with its thinking; where the model can't keep it, nothing is released.","level":"advanced"},
  {"id":"model.why-not","zh":"知道模型为什么用不了","en":"See why a model can't be used","what":"A sentence for each reason before anything is sent."},
] as const satisfies readonly Feature<"model">[];
