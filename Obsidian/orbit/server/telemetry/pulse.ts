import { randomBytes } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import type { Server } from "node:http";
import { createServer, type Server as Port } from "node:net";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import { isDay } from "../../src/shared/day.ts";
import { serve } from "./server.ts";
import { lock, readSettings, usual, writeSettings } from "./settings.ts";
import { Refusal, Store, Unavailable, type Surroundings } from "./store.ts";

const help = `pulse init FOLDER [--port 8411] [--spare 50]   make the store in a new folder directly on its own disk; spare: GB that stay free
pulse password                                 set the pass phrase of the maintainer's page, at least six random words
pulse serve                                    receive, on 127.0.0.1 only
pulse build FILE.json FILE.map ...             add releases, each with its source map
pulse end VERSION                              stop evaluating a release; its devices stop sending
pulse export [--from DAY] [--to DAY] [--raw]   sums as JSON, or the messages themselves, one a line
pulse delete --day DAY | --version VERSION | --all   for good, while the server is stopped

--settings FILE   instead of ${usual}`;

const listening = (server: Port, port: number): Promise<void> => new Promise((resolve, reject) => {
  server.once("error", (error: NodeJS.ErrnoException) => reject(error.code === "EADDRINUSE" ? new Refusal("Port " + port + " is in use. The server runs already, or something else does.") : error));
  server.listen(port, "127.0.0.1", resolve);
});

async function askPhrase(): Promise<string> {
  const terminal = process.stdin.isTTY, silent = new Writable({ write: (_, __, done) => done() });
  const lines = createInterface({ input: process.stdin, output: silent, terminal });
  const ask = async (question: string): Promise<string> => { if (terminal) process.stderr.write(question); const line = await lines.question(""); if (terminal) process.stderr.write("\n"); return line; };
  try {
    const phrase = await ask("Pass phrase, not shown: ");
    if (terminal && await ask("Once more: ") !== phrase) throw new Refusal("The two are not the same.");
    return phrase;
  } finally { lines.close(); }
}

/** Returns the server, if the command started one. */
export async function run(args: readonly string[], print: (line: string) => void, surroundings: Surroundings = {}): Promise<Server | undefined> {
  const { values, positionals: [command, ...rest] } = parseArgs({
    args: [...args], allowPositionals: true,
    options: { settings: { type: "string", default: usual }, port: { type: "string", default: "8411" }, spare: { type: "string", default: "50" }, from: { type: "string" }, to: { type: "string" }, raw: { type: "boolean" }, day: { type: "string" }, version: { type: "string" }, all: { type: "boolean" } },
  });
  const file = values.settings;
  for (const day of [values.from, values.to, values.day]) if (day !== undefined && !isDay(day)) throw new Refusal(day + " is no day. Write it as 2027-01-31.");

  if (command === "init" && rest.length === 1) {
    const settings = { folder: rest[0]!.replace(/\/+$/, ""), port: Number(values.port), store: randomBytes(16).toString("hex"), spare: Number(values.spare) * 1e9 };
    if (!settings.folder.startsWith("/") || !(settings.port > 0 && settings.port < 65_536 && settings.spare >= 0)) throw new Refusal(help);
    if (await access(file).then(() => true, () => false)) throw new Refusal(file + " exists already.");
    try { await Store.create(settings, surroundings); } catch (error) {
      if (error instanceof Unavailable) throw new Refusal(settings.folder + " would not lie directly on a disk of its own.", { cause: error });
      throw error;
    }
    await writeSettings(file, settings);
    print("Made " + settings.folder + " and " + file);
    return undefined;
  }
  if (command === undefined || !["password", "serve", "build", "end", "export", "delete"].includes(command)) throw new Refusal(help);
  const settings = await readSettings(file), store = new Store(settings, surroundings);

  if (command === "password") {
    await writeSettings(file, { ...settings, phrase: await lock(await askPhrase()) });
    print("The new pass phrase holds from now on.");
  } else if (command === "serve") {
    const server = serve({ store, phrase: async () => (await readSettings(file)).phrase, log: line => print(store.today + " " + line) });
    await listening(server, settings.port);
    print(store.today + " listening on 127.0.0.1:" + settings.port);
    return server;
  } else if (command === "build" && rest.length > 0) {
    for (const json of rest.filter(name => name.endsWith(".json"))) {
      const map = rest.find(name => name === json.replace(/\.json$/, ".map"));
      if (map === undefined) throw new Refusal(json + " needs its .map beside it, and both in the command.");
      print("Added " + await store.addBuild(await readFile(json, "utf8"), await readFile(map, "utf8")));
    }
  } else if (command === "end" && rest.length === 1) {
    await store.endBuild(rest[0]!);
    print(rest[0] + " is no longer evaluated.");
  } else if (command === "export") {
    const from = values.from ?? "0001-01-01", to = values.to ?? "9999-12-31";
    for await (const one of values.raw ? store.messages(from, to) : store.look(from, to)) print(typeof one === "string" ? one : JSON.stringify(one));
  } else if (command === "delete" && [values.day, values.version, values.all].filter(Boolean).length === 1) {
    const port = createServer();
    await listening(port, settings.port);
    try {
      const days = await store.delete(values.day ? { day: values.day } : values.version ? { version: values.version } : "all");
      print(days.length ? "Deleted from " + days.join(", ") : "There was nothing to delete.");
    } finally { port.close(); }
  } else throw new Refusal(help);
  return undefined;
}

if (import.meta.main) {
  run(process.argv.slice(2), line => console.log(line)).catch((error: unknown) => {
    if (!(error instanceof Refusal || error instanceof Unavailable)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  });
}
