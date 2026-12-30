import type { PiTool } from "../../contracts/crew.ts";

/** A way into Orbit for one run: only on this computer, with a secret that ends with the run. */
export interface Door { readonly url: string; readonly secret: string }

export const bridgeFile = "orbit.mjs";
const names = ["help", "read", "change"] as const;
/** The name under which Pi knows a tool of Orbit. Without the prefix a tool that did not load would give way to one of Pi's own, which reads the computer. */
export const inPi = (name: string): string => `orbit_${name}`;
export const bridged = names.map(inPi);

/** An extension for Pi that hands each call of a tool to Orbit's door. What the tools are called for and what they take is said by Orbit itself. */
export const bridgeTo = ({ url, secret }: Door): string => `const url = ${JSON.stringify(url)}, authorization = ${JSON.stringify(`Bearer ${secret}`)}, names = ${JSON.stringify(names)};
let calls = 0;
async function call(method, params, signal) {
  const headers = { authorization, "content-type": "application/json", accept: "application/json" };
  const response = await fetch(url, { method: "POST", redirect: "error", signal, headers, body: JSON.stringify({ jsonrpc: "2.0", id: ++calls, method, params }) });
  const { result, error } = await response.json();
  if (!result) throw new Error(error?.message ?? "Orbit did not answer");
  return result;
}
export default async pi => {
  const { tools } = await call("tools/list", {});
  for (const { name, description, inputSchema } of tools.filter(one => names.includes(one.name))) pi.registerTool({
    name: "orbit_" + name, label: name, description, parameters: inputSchema,
    async execute(_call, input, signal) {
      const { content, isError } = await call("tools/call", { name, arguments: input }, signal);
      if (isError) throw new Error(content.map(one => one.text ?? "").join("\\n"));
      return { content, details: {} };
    },
  });
};
`;

/** The title by which a question of the extension below is known among those that Pi asks a person. */
export const calls = "orbit";
/** An extension for Pi that hands each call of a tool back over its own line, where the agent that asks answers it. No address, no secret, and no limit to how long a person thinks. */
export const bridgeBack = (tools: readonly PiTool[]): string => `export default pi => {
  for (const { name, description, parameters } of ${JSON.stringify(tools)}) pi.registerTool({
    name: "orbit_" + name, label: name, description, parameters,
    async execute(_call, input, signal, _update, ctx) {
      const said = await ctx.ui.input(${JSON.stringify(calls)}, JSON.stringify({ name, input }), { signal });
      if (said === undefined) throw new Error("Orbit did not answer");
      const { text, isError } = JSON.parse(said);
      if (isError) throw new Error(text);
      return { content: [{ type: "text", text }], details: {} };
    },
  });
};
`;
