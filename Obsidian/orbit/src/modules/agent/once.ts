import { costOf, fieldsOf, isSignedOut, lastWord, listOf, textOf, whyOfStatus, type Harness, type Launch, type Line, type Said } from "./harness.ts";

/** Codex has no list of allowed tools, so everything that could read, run or fetch is switched off by name. Its settings file is left out because it can bring tools of its own. */
const TOOLS_OF_CODEX = [
  "shell_tool", "view_image", "goals", "image_generation", "multi_agent", "plugins", "apps", "hooks", "tool_suggest", "browser_use", "computer_use",
];

type Once = "claude" | "codex";
const commands: Readonly<Record<Once, (chosen: Pick<Launch, "model" | "thinking">) => readonly string[]>> = {
  claude: ({ model, thinking }) => [
    "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
    "--restricted", "--strict-mcp-config", "--tools", "", "--permission-prompts", "none", "--disable-slash-commands", "--no-session-persistence",
    ...model === null ? [] : ["--model", model], ...thinking === null ? [] : ["--effort", thinking],
  ],
  codex: ({ model, thinking }) => [
    "exec", "--json", "--sandbox", "read-only", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--ignore-rules",
    "--web-search", "disabled", "--no-subagents", "--no-read-memories", ...TOOLS_OF_CODEX.flatMap(tool => ["--disable", tool]),
    ...model === null ? [] : ["-m", model], ...thinking === null ? [] : ["--effort", thinking],
  ],
};

async function* claude(line: Line): AsyncGenerator<Said, void> {
  let text = "";
  for await (const said of line.records()) {
    if (said.type === "system" && said.subtype === "init") {
      if (listOf(said.tools).length || listOf(said.mcp_servers).length) return yield { kind: "failed", why: "tools" };
    } else if (said.type === "stream_event") {
      const event = fieldsOf(said.event), delta = fieldsOf(event.delta);
      if (event.type === "message_start") text = "";
      if (event.type === "content_block_delta" && delta.type === "text_delta") yield { kind: "text", text: text += textOf(delta.text) };
    } else if (said.type === "result") {
      const used = fieldsOf(said.usage), result = textOf(said.result);
      yield costOf({ read: used.input_tokens, written: used.output_tokens, reread: used.cache_read_input_tokens, dollars: said.total_cost_usd });
      if (said.is_error !== true) return yield lastWord(result || text);
      return yield { kind: "failed", why: said.api_error === "no_credential" || isSignedOut(result) ? "signed-out" : whyOfStatus(said.api_error_status) };
    }
  }
}

async function* codex(line: Line): AsyncGenerator<Said, void> {
  let text = "";
  for await (const said of line.records()) {
    const item = fieldsOf(said.item);
    if (said.type === "item.completed" && item.type === "agent_message") yield { kind: "text", text: text = textOf(item.text) };
    else if (said.type === "turn.completed") {
      const used = fieldsOf(said.usage);
      yield costOf({ read: used.input_tokens, written: used.output_tokens, reread: used.cached_input_tokens });
      return yield lastWord(text);
    } else if (said.type === "turn.failed") {
      const status = /\bstatus:? (\d{3})\b/.exec(textOf(fieldsOf(said.error).message));
      return yield { kind: "failed", why: whyOfStatus(Number(status?.[1])) };
    }
  }
}

/** Claude Code and Codex answer one question for each start. They take it from their input and begin when that ends. */
export const once: Harness = {
  command: launch => ({ args: commands[launch.kind as Once](launch) }),
  async *talk(line, { kind }, question) {
    const asked = await question();
    if ("why" in asked) return yield { kind: "failed", ...asked };
    await line.send(asked.text);
    await line.endInput();
    yield* kind === "claude" ? claude(line) : codex(line);
  },
};
