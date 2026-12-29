/** A way into Orbit for one run: only on this computer, with a secret that ends with the run. */
export interface Door { readonly url: string; readonly secret: string }

export const bridgeFile = "orbit.mjs";
const names = ["help", "read", "change"] as const;
/** The names under which Pi knows the tools of Orbit, and the only ones that it gets. */
export const bridged = names.map(name => `orbit_${name}`);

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
