import { desktopWeb } from "../src/platform/desktop/web.ts";
import { createWeb } from "../src/platform/net/channel.ts";
import { Refusal } from "../src/kernel/index.ts";

const route = process.argv[2] ?? "DIRECT";
const url = process.argv[3] ?? "https://example.org/";
const desktop = desktopWeb(async () => route);
const web = createWeb({
  ports: {
    ...desktop,
    async proxy(origin, signal) {
      const choice = await desktop.proxy(origin, signal);
      console.log("Proxy:", choice.split(" ", 1)[0]);
      return choice;
    },
    async lookup(host, signal) {
      const addresses = await desktop.lookup(host, signal);
      console.log("Local DNS:", host, addresses.join(", "));
      return addresses;
    },
    async verify(host, signal, proxy) {
      console.log("Checking both address families over HTTPS");
      const proof = await desktop.verify(host, signal, proxy);
      console.log("Verified:", proof.kind === "public" ? proof.addresses.join(", ") : "unreachable");
      return proof;
    },
    async send(hop) {
      console.log("TLS:", hop.url.hostname, "at", hop.address ?? hop.name);
      const reply = await desktop.send(hop);
      console.log("HTTP:", reply.status);
      return reply;
    },
  },
  signal: new AbortController().signal, online: () => true,
  later(ms, run) { const timer = setTimeout(run, ms); return () => clearTimeout(timer); },
});
try {
  const answer = await web.fetch({ url, kind: "head", most: 524288 }, new AbortController().signal);
  console.log("Route:", answer.route.join(", "), "Bytes:", answer.body.length);
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  console.error(error.says.en, error.says.zh);
  process.exitCode = 1;
}
