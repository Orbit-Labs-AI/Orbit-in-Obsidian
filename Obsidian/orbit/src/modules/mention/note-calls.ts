import { whyNot } from "../../contracts/agent.ts";
import { commentOf, createComment, openThread, threadOf, type CommentKey } from "../../contracts/comment.ts";
import { getOutline } from "../../contracts/docmodel.ts";
import type { FileKey, FileRegister } from "../../contracts/document.ts";
import type { AgentRef, Send } from "../../contracts/mention.ts";
import { newMessage } from "../../contracts/message.ts";
import { Refusal, type Stay } from "../../kernel/index.ts";
import { ActionRow, Button, fill, h, sentence, toast, type Child, type Live, type Screens } from "../../ui/index.ts";
import { nameOf, type AgentRow } from "./list.ts";
import { refusals, words } from "./words.ts";

export type NoteCalls = ReturnType<typeof noteCalls>;

export function noteCalls(stay: Stay, ui: Screens, agents: Live<readonly AgentRow[]>, register: () => Pick<FileRegister, "privacy" | "keyOf"> | undefined) {
  const shared = (path: string) => stay.workspace.kind === "team" && register()?.privacy(path, stay) === "shared";
  const open = (comment: CommentKey) => stay.call(openThread, { thread: threadOf(comment), comment });
  return {
    shared,
    blocked(path: string, agent: AgentRef): Child {
      if (shared(path)) return null;
      const why = register()?.privacy(path, stay) === "private"
        ? fill(words.privateNote, { agent: nameOf(agents.value, agent) })
        : [refusals.private.zh, refusals.private.en] as const;
      return h(ActionRow, { label: words.askHere }, sentence(words.why, { why }, "side"),
        h(Button, { label: words.askByMessage, onPress: () => ui.open(newMessage, { to: [{ to: "agent", person: agent.person, agent: agent.agent }] }) }));
    },
    async prepare(from: Send, file: FileKey, path: string, text: string): Promise<Send> {
      const { on, seen } = from.about[0];
      const current = () => shared(path) && register()?.keyOf(path, stay) === file;
      if (on.to !== "place" || !current()) throw new Refusal("not-shared", whyNot("not-shared"));
      const since = seen ?? (await stay.call(getOutline, { file: path })).out.version;
      const comment = commentOf(from.key);
      return {
        ...from, source: comment, publish: { as: "comment", file },
        async leave() {
          if (await ui.notes.text(path) !== text || from.signal?.aborted || !current()) throw new Refusal("changed", whyNot("changed"));
          await stay.call(createComment, { comment, text: from.words, on: { passages: [{ at: on.place, since }] } });
          await from.leave();
        },
      };
    },
    show(comment: CommentKey) {
      const notice = () => toast(ui.here, { key: comment, text: words.askedByComment, action: { label: words.open, onPress: () => open(comment) } });
      if (ui.host.hands.peek().form === "phone") return notice();
      void open(comment).then(undefined, error => { ui.host.report(error); notice(); });
    },
  };
}
