import type { Work } from "../../contracts/door.ts";

/** The provider in the name of a model, `server:x/llama`, is the key of the server where it is one of the person's own. */
export const isOwn = (provider: string): provider is `server:${string}` => provider.startsWith("server:");

/** Servers name their models and don't say what each is for. */
export function workOf(model: string): Work {
  const name = model.toLowerCase();
  if (/rerank|(?:^|\/)jev\b/.test(name)) return "ranking";
  return /embed|(?:^|[/_-])(?:bge|e5|gte|minilm|mxbai|arctic)(?:[-_:.]|$)|voyage/.test(name) ? "vectors" : "answers";
}
/** Ollama passes such a model on to its own cloud, although it is asked on this computer. */
export const runsElsewhere = (model: string): boolean => /[:-]cloud$/i.test(model);
