import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"model.account-in-use","zh":"选择由哪个账号付费","en":"Choose which account pays","what":"Where there are several accounts at one provider, one is in use on each device; another never steps in by itself.","platforms":"all"},
  {"id":"model.choose","zh":"选择回答用的模型","en":"Choose the model that answers","what":"One sentence names the model for everything, and a chat or a request can have its own. An agent can change the choice and return its previous value for Undo, but cannot choose who pays or agree to send.","platforms":"all"},
  {"id":"model.cost-limit","zh":"限制每月费用","en":"Limit the cost of a month","what":"By Orbit's estimate: a request reserves the most it can cost before it is sent, and one that could go beyond the limit isn't sent.","platforms":"all"},
  {"id":"model.disclosure","zh":"同意之后才发送内容","en":"Agree before text is sent","what":"The words say who receives what, who pays and at which price. Another recipient, address, key, model or price asks again before anything goes there. An agent may withdraw permission but only the person can grant it again.","platforms":"all"},
  {"id":"model.longest-answer","zh":"限制一次回答的长度","en":"Limit the length of one answer","what":"A limit in tokens for the whole answer, with thinking, tool rounds and further attempts. It is written into what leaves; where it can't be kept, nothing is sent.","level":"advanced","platforms":"all"},
  {"id":"model.own-server","zh":"使用自己的模型服务","en":"Use a model server of my own","what":"A model on this computer or at an address of mine, without an account at a company.","level":"advanced","platforms":{"mobile":"no: running a local model server needs a computer; choose a supported web provider instead"}},
  {"id":"model.search-models","zh":"选择搜索用的模型","en":"Choose the models for search","what":"A model on this computer for the vectors and, if wanted, one that ranks the results. A provider's model is shown as not tried yet.","level":"advanced","platforms":{"mobile":"no: local models for vectors and ranking need a computer"}},
  {"id":"model.thinking","zh":"选择思考档位","en":"Choose the thinking level","what":"Only levels that the chosen model offers; one that it lacks is never replaced in silence.","platforms":"all"},
  {"id":"model.usage","zh":"查看模型用量和费用","en":"See tokens and cost of models","what":"By day, model and account on this device, estimated, with requests whose end or count nobody knows at their most.","level":"advanced","platforms":"all"},
  {"id":"model.why-not","zh":"知道模型为什么用不了","en":"See why a model can't be used","what":"A sentence for each reason, with the way out beside it, before anything is sent.","platforms":"all"},
] as const satisfies readonly Feature<"model">[];
