import {
  collection, command, contract, digest, flag, give, key, list, long, maybe, one, operation, orNull, setting, shape, text, view, way, whole, writes,
  type Key, type Name, type Of, type Rec, type Stay,
} from "../kernel/index.ts";
import { belowAnswer, BUILT_IN, drivers, refusals, requests } from "./agent.ts";
import { answers } from "./answer.ts";
import { contextLimits } from "./context.ts";
import { drafts, noteMarks } from "./editor.ts";
import { eraseCopies, eraseDependents } from "./erase.ts";
import { asked, type RequestKey } from "./ask.ts";
import { messages } from "./message-records.ts";
import { privateFiles, workers } from "./services.ts";
import { undoSteps } from "./tool.ts";

export type ChatKey = Key<"chat">;
export type TurnKey = Key<"turn">;

/** `history`: characters of earlier exchanges that go to the model with a question. `waiting`: questions that may stand in line. */
export const limits = { title: 60, words: 1_000_000, history: 60_000, drawn: 30, instructions: 4_000, waiting: 5, along: 20 } as const;

/** The question that a sending writes, and the chat that begins with it: the same after a crash and a second press. */
export const turnOf = (sending: string): TurnKey => `turn:${digest(JSON.stringify([sending, "turn"]))}`;
export const teamTurnOf = (member: string, sending: string): TurnKey => `turn:team-${digest(JSON.stringify([member, sending]))}`;
export const isTeamTurn = (key: string) => key.startsWith("turn:team-");
export const chatOf = (first: TurnKey): ChatKey => `chat:${digest(first)}`;
/** One answer for each request, on every device that writes it. */
export const answerOf = (request: RequestKey): TurnKey => `turn:${request.slice("request:".length)}`;
export const readingOf = (request: RequestKey): Key<"reading"> => `reading:${request.slice("request:".length)}`;
export const NEW = "new";
export const NEW_TEAM = "new-team";
export const nextOf = (chat: string): Key<"next"> => `next:${chat}`;
export const draftOf = (person: string, chat: ChatKey | typeof NEW | typeof NEW_TEAM): readonly ["alphaino", string, string] => ["alphaino", person, chat];

const { about, names } = asked.fields;
const title = text(200, { zh: "对话的标题", en: "The title of the chat" });
const model = text(400, { zh: "哪个模型，如 anthropic/claude-opus-5-6", en: "Which model, such as anthropic/claude-opus-5-6" });
const thinking = text(80, { zh: "思考档位，必须是这个模型提供的", en: "Thinking level, one that this model offers" });
/** Brought in from outside the vault. `name` is what `privateFiles.put` gave, and becomes `privateFile()` once core-private-files is there. */
const file = shape({ name: text(200), title: text(200), type: text(100) });
const files = list(file, limits.along, { zh: "从仓库外带进来的文件", en: "Files brought in from outside the vault" });
export type Brought = Of<typeof file>;

const member = maybe(text(80, { zh: "共享对话的发起人", en: "Member who started the team chat" }));
export const chats = collection({
  id: "alphaino.chats", feature: "alphaino.chat-list", name: { zh: "对话", en: "Chats" }, key: { chat: key("chat") }, shownAs: "title",
  fields: { member, title, about: maybe(about), model: maybe(model), thinking: maybe(thinking), last: maybe(key("turn")) },
  quiet: ["last"],
});
export type Chat = Rec<typeof chats>;

/** Never changed once it is written. Without `after` it is a question, otherwise the answer to that one. `about` has the question first in what was asked, so it stands here without it. */
export const turns = collection({
  id: "alphaino.turns", feature: "alphaino.chat", name: { zh: "对话中的问与答", en: "Questions and answers of chats" }, key: { turn: key("turn") },
  fields: { chat: maybe(key("chat")), after: maybe(key("turn")), words: long(limits.words), wordsDigest: maybe(text(80)), names, about, files, request: maybe(key("request")), whole: flag() },
});
export type Turn = Rec<typeof turns>;

export function memberChat(chat: Chat): boolean {
  return !chat.$.private && !!chat.member && chat.$.made.by?.person === chat.member && !chat.$.made.by.agent &&
    !chat.about?.length && !chat.model && !chat.thinking;
}

export function inChat(turn: Turn, chat: Chat): boolean {
  if (turn.chat !== chat.chat || turn.$.private !== chat.$.private) return false;
  if (chat.$.private) return true;
  const by = turn.$.made.by;
  return memberChat(chat) && by?.person === chat.member && !turn.files.length && !turn.about.length && !turn.names.length &&
    (turn.after ? isTeamTurn(turn.after) && by?.agent?.id === BUILT_IN : isTeamTurn(turn.turn) && !by?.agent);
}

const source = shape({
  n: whole(1, contextLimits.maxSources), address: text(contextLimits.maxAddress), revision: text(contextLimits.maxRevision), title: text(contextLimits.maxTitle), cited: flag(), private: flag(),
});
export type Source = Of<typeof source>;
/** What was read for the answer to a request, wherever that answer went. `left`: parts that could not be read; `earlier`: exchanges of the chat that did not fit. */
export const readings = collection({
  id: "alphaino.readings", feature: "alphaino.answer-sources", name: { zh: "回答时读到的内容", en: "What was read for an answer" }, key: { reading: key("reading") },
  fields: { sources: list(source, contextLimits.maxSources), left: whole(0, 1_000_000), earlier: whole(0, 1_000_000) },
});

/** What goes along with the next question of a chat, or of a new one: kept at once, so that nothing is lost when a phone ends the app. */
export const nexts = collection({
  id: "alphaino.nexts", feature: "alphaino.attach", name: { zh: "下一个问题带上的内容", en: "What goes along with the next question" }, place: "device",
  key: { next: key("next") },
  fields: { about, files, model: maybe(model), thinking: maybe(thinking) },
});

const chat = key("chat", { zh: "哪段对话", en: "Which chat" }), turn = key("turn", { zh: "哪一条问或答", en: "Which question or answer" }), request = key("request", { zh: "哪一个请求", en: "Which request" });
const words = text(limits.words, { zh: "内容，Markdown", en: "The words, in Markdown" });
const shown = shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) });
const onlyOrbit: Name = { zh: "只有 Orbit 自己可以这样记录", en: "Only Orbit itself records this" };

export const chatRefusals = {
  audience: { zh: "团队对话只能由发起人发送纯文字。私密内容、附件和密钥不能共享。", en: "Only the member who started a team chat can send text to it. Keep private context, attachments and credentials out of team chats." },
  secret: { zh: "回答中可能包含密钥或登录凭据，未写入团队对话。", en: "This reply may contain a key or sign-in credential. It was not added to the team chat." },
  empty: { zh: "还没有写内容", en: "Nothing is written yet" },
  taken: { zh: "这个编号下已有另一条内容，这次没有写入；你的文字还在", en: "Something else stands under this key. Nothing was written, and your words are still here" },
  deleted: { zh: "这段对话已删除，没有写入；你的文字还在", en: "This chat was deleted, so nothing was written; your words are still here" },
  "not-yours": { zh: "只有处理这个请求的运行可以写它的回答", en: "Only the run that works on this request may write its answer" },
  "at-work": { zh: "AlphainO 还在这段对话里工作，请先停止", en: "AlphainO is still working in this chat; stop it first" },
  "not-deleted": { zh: "这段对话没有被删除", en: "This chat is not deleted" },
} as const satisfies Record<string, Name>;

export const openChat = operation({
  id: "alphaino.open", feature: "alphaino.chat", does: "read", agent: "may",
  name: { zh: "打开 AlphainO", en: "Open AlphainO" },
  what: { zh: "在笔记旁打开一段对话，可以停在其中一条；不写就是上一次的对话。什么都不写入。", en: "Opens a chat beside the notes, at one of its entries if wanted; without a name it is the last one. Writes nothing." },
  input: shape({ chat: maybe(chat), turn: maybe(turn) }), output: shown,
  example: { input: { chat: "chat:k7m2q9xd4p" } },
});
export const openNew = operation({
  id: "alphaino.open-new", feature: "alphaino.chat", does: "read", agent: "may",
  name: { zh: "就这里问 AlphainO", en: "Ask AlphainO about this" },
  what: { zh: "打开一段新对话：选中了文字就关于它，否则关于这篇笔记，也可以直接给出内容和写好的问题。问题只放进输入框，由本人看过再发送；已有的草稿保留在前面。", en: "Opens a new chat on what is selected, else on the note, or on what is given, with a question already written if wanted. The question only stands in the field: the person reads and sends it, and a draft that is there stays before it." },
  input: shape({
    path: maybe(text(1_000, { zh: "哪篇笔记", en: "Which note" })), about: maybe(about),
    words: maybe(text(20_000, { zh: "写好的问题，等本人发送", en: "The question as it is written, for the person to send" })),
  }), output: shown,
  example: { input: { path: "Projects/Delta.md" } },
});

/** The write behind Send, called by the way that also asks (`mention.asking`). By itself it asks nobody. */
export const createQuestion = operation({
  id: "alphaino.create-question", feature: "alphaino.chat", does: "write", agent: "may",
  name: { zh: "把问题写进对话", en: "Write a question into a chat" },
  what: { zh: "不指定 chat 时新建对话。默认私密；只有本人提供 share 发送编号才会写入团队对话。此操作本身不会请求 Agent。", en: "Omit chat to start a conversation. Questions are private unless the member supplies a share key for a team chat. This operation does not call an agent." },
  input: shape({
    share: maybe(text(240, { zh: "仅限新发的团队消息：用同一个发送编号重试，其他人可阅读问题和回答", en: "Share this new question and its reply with the team. Reuse the same sending key for a retry." })),
    turn: maybe(key("turn", { zh: "新问题的编号，由发送的键得出；不写则自动生成", en: "The key that the question gets, made from the key of the sending; made up without it" })),
    chat: maybe(chat), words, names: maybe(names), about: maybe(about), files: maybe(files), model: maybe(model), thinking: maybe(thinking),
  }),
  output: shape({ chat: key("chat"), turn: key("turn") }),
  writes: [writes(chats, { create: true, fields: ["last"] }), writes(turns, { create: true })],
  refuses: { audience: chatRefusals.audience, empty: chatRefusals.empty, taken: chatRefusals.taken, deleted: chatRefusals.deleted },
  says: (_, language) => language === "zh" ? "把问题写进对话" : "Write a question into a chat",
  example: { input: { words: "What does this note leave open?" } },
});
/** Chat and question are read from the request, never taken from the caller. A second answer to the same request is not written, and the caller is told so. */
export const addAnswer = operation({
  id: "alphaino.add-answer", feature: "alphaino.live-answer", does: "write", agent: "may",
  name: { zh: "把回答写进对话", en: "Write an answer into a chat" },
  what: { zh: "写下一个请求的回答，只写一次；对话和问题由请求决定。只有处理它的运行可以写。", en: "Writes the answer to a request, once; the request says which chat and question. Only the run that works on it may do so." },
  input: shape({ request, words, whole: flag({ zh: "是否写完", en: "Whether it was finished" }) }),
  output: shape({ turn: key("turn"), already: flag({ zh: "之前已写入", en: "It stood there before" }) }),
  writes: [writes(chats, { fields: ["last"] }), writes(turns, { create: true })],
  refuses: { empty: chatRefusals.empty, deleted: chatRefusals.deleted, secret: chatRefusals.secret, "not-yours": chatRefusals["not-yours"], over: refusals.over },
  says: (_, language) => language === "zh" ? "把回答写进对话" : "Write the answer into the chat",
});
export const updateChat = operation({
  id: "alphaino.update-chat", feature: "alphaino.model-choice", does: "write", agent: "may",
  name: { zh: "修改对话的标题或模型", en: "Change the title or model of a chat" },
  what: { zh: "改标题，或为之后的问题换模型和思考档位；null 表示按这台设备的设置。已有的回答不变。", en: "Changes the title, or the model and thinking level of its next questions; null means as this device is set. Answers that stand there stay as they are." },
  input: shape({ chat, title: maybe(title), model: maybe(orNull(model)), thinking: maybe(orNull(thinking)) }),
  writes: [writes(chats, { fields: ["title", "model", "thinking"] })],
  refuses: { empty: { zh: "标题不能为空", en: "A title needs at least one letter" } },
  says: ({ chat, title }, language, nameOf) => title === undefined
    ? language === "zh" ? `为对话“${nameOf(chat)}”换模型` : `Change the model of the chat "${nameOf(chat)}"`
    : language === "zh" ? `把对话“${nameOf(chat)}”改名为“${title}”` : `Rename the chat "${nameOf(chat)}" to "${title}"`,
  saysField: "title",
  example: { input: { chat: "chat:k7m2q9xd4p", title: "Tides of the harbour" } },
});
export const deleteChat = operation({
  id: "alphaino.delete-chat", feature: "alphaino.chat-list", does: "write", agent: "may",
  name: { zh: "删除对话", en: "Delete a chat" },
  what: { zh: "在你的所有设备上隐藏一段对话，可以恢复；文字仍留在你的记录文件中。", en: "Hides a chat on all your devices, and it can be restored; its words stay in the files of your records." },
  input: shape({ chat }), writes: [writes(chats, { delete: true })],
  refuses: { "at-work": chatRefusals["at-work"] },
  says: ({ chat }, language, nameOf) => language === "zh" ? `删除对话“${nameOf(chat)}”` : `Delete the chat "${nameOf(chat)}"`,
  example: { input: { chat: "chat:k7m2q9xd4p" } },
});
export const restoreChat = operation({
  id: "alphaino.restore-chat", feature: "alphaino.chat-list", does: "write", agent: "may",
  name: { zh: "恢复对话", en: "Restore a chat" },
  what: { zh: "让删除的对话连同其中的问与答回来。", en: "Brings a deleted chat back with its questions and answers." },
  input: shape({ chat }), writes: [writes(chats, { delete: true })],
  refuses: { "not-deleted": chatRefusals["not-deleted"] },
  says: (_, language) => language === "zh" ? "恢复这段对话" : "Restore this chat",
  example: { input: { chat: "chat:k7m2q9xd4p" } },
});
export const listChats = operation({
  id: "alphaino.list-chats", feature: "alphaino.chat-list", does: "read", agent: "may",
  name: { zh: "列出对话", en: "List chats" },
  what: { zh: "按最近一次问答排列，可用标题里的字查找。正文里的字由搜索查找。", en: "By their last question or answer, found by letters of the title. Words inside a chat are found by the search." },
  input: shape({ words: maybe(text(200, { zh: "标题里的字", en: "Letters of the title" })), limit: maybe(whole(1, 200, { zh: "最多几段", en: "How many at most" })), after: maybe(text(400, { zh: "上一次回答中的 next", en: "`next` of the answer before" })) }),
  output: shape({
    chats: list(shape({ chat: key("chat"), member, title, last: text(40, { zh: "最近一次问答的时间", en: "When it was last asked or answered" }), turns: whole(0, 1_000_000) }), 200),
    next: orNull(text(400)),
  }),
  example: { input: { words: "harbour" } },
});
export const getChat = operation({
  id: "alphaino.get-chat", feature: "alphaino.chat", does: "read", agent: "may",
  name: { zh: "读取对话", en: "Read a chat" },
  what: { zh: "给出放得下的最近几条，按阅读顺序排列；left 说明还有多少条更早的。", en: "Gives the newest entries that fit, in reading order; left says how many are older." },
  input: shape({
    chat, before: maybe(key("turn", { zh: "只要这一条之前的", en: "Only what stands before this one" })),
    budget: maybe(whole(200, limits.words, { zh: "最多多少字，默认 12000", en: "Characters at most, 12,000 unless said otherwise" })),
  }),
  output: shape({
    title, about: orNull(about), model: orNull(model), thinking: orNull(thinking),
    turns: list(shape({ turn: key("turn"), after: orNull(key("turn")), at: orNull(text(40)), words, cut: whole(0, limits.words, { zh: "没有放下的字数", en: "Characters that did not fit" }), about, files, whole: flag() }), 10_000),
    left: whole(0, 1_000_000),
  }),
  example: { input: { chat: "chat:k7m2q9xd4p" } },
});

export const keepReading = operation({
  id: "alphaino.keep-reading", feature: "alphaino.answer-sources", does: "write", agent: "may",
  name: { zh: "记下读到的内容", en: "Record what was read" },
  what: { zh: "只由 Orbit 自己记录：写入回答之前，记下交给模型的来源和版本。", en: "Recorded only by Orbit itself, before the answer is written: the sources that went to the model, with their versions." },
  input: shape({ request, ...readings.fields }), writes: [writes(readings, { create: true })],
  refuses: { "not-allowed": onlyOrbit },
  says: (_, language) => language === "zh" ? "记下回答所读的内容" : "Record what was read for an answer",
});
export const getSources = operation({
  id: "alphaino.get-sources", feature: "alphaino.answer-sources", does: "read", agent: "may",
  name: { zh: "查看回答的依据", en: "See what an answer rests on" },
  what: { zh: "列出回答时读到的内容，以及之后有没有改过。你现在不能查看的来源不给出标题和位置。", en: "Lists what was read for an answer and whether it has changed since. A source that you may not see now comes without title and place." },
  input: shape({ request }),
  output: shape({
    sources: list(shape({
      n: whole(1, contextLimits.maxSources), cited: flag({ zh: "回答中引用了它", en: "The answer cites it" }), title: orNull(text(contextLimits.maxTitle)), address: orNull(text(contextLimits.maxAddress)),
      state: one({
        same: { zh: "没有变化", en: "Unchanged" }, changed: { zh: "读过之后改过", en: "Changed since it was read" }, gone: { zh: "已经不在了", en: "No longer there" },
        "not-here": { zh: "还没有同步到这台设备", en: "Not on this device yet" }, "not-allowed": { zh: "你现在不能查看", en: "You may not see it now" },
      }),
    }), contextLimits.maxSources),
    left: readings.fields.left, earlier: readings.fields.earlier,
  }),
  example: { input: { request: "request:k7m2q9xd4p" } },
});
const nextInput = shape({
  chat: text(80, { zh: "哪段对话，或 new", en: "Which chat, or new" }), about, files, model: maybe(orNull(model)), thinking: maybe(orNull(thinking)),
  after: maybe(orNull(text(80, { zh: "只撤销这次修改", en: "Undo only this change" }))),
});
const previousNext = shape({ back: nextInput });

export const setNext = operation({
  id: "alphaino.set-next", feature: "alphaino.attach", does: "write", agent: "may",
  name: { zh: "记下要带上的内容", en: "Keep what goes along" },
  what: { zh: "在这台设备上记下下一个问题会带上的段落和文件，以及新对话所选的模型。", en: "Keeps on this device the passages and files of the next question, and the model chosen for a new chat." },
  input: nextInput, output: previousNext,
  says: (_, language) => language === "zh" ? "更新下一个问题的附件和选项" : "Update attachments and choices for the next question",
  writes: [writes(nexts, { create: true, fields: ["about", "files", "model", "thinking"] })],
});

export const clearNext = operation({
  id: "alphaino.clear-next", feature: "alphaino.attach", does: "write", silent: true, agent: "may",
  name: { zh: "清除下一个问题的附件和选项", en: "Clear attachments and choices for the next question" },
  what: { zh: "清除这台设备上这次发送用过的内容，不改动后来加上的内容。", en: "Clear what this sending used on this device, without clearing anything added since." },
  input: shape({ chat: nextInput.fields.chat, after: nextInput.fields.after }), output: previousNext, writes: [writes(nexts, { delete: true })],
});

export async function saveNext(stay: Pick<Stay, "get" | "call">, input: Of<typeof setNext.input>): Promise<void> {
  const row = stay.get(nexts, nextOf(input.chat));
  const model = input.model === undefined ? row?.model : input.model;
  const thinking = input.thinking === undefined ? row?.thinking : input.thinking;
  if (input.about.length || input.files.length || model || thinking) {
    await stay.call(setNext, input, row ? { expect: row.$.revision } : {});
  } else if (row) await stay.call(clearNext, { chat: input.chat, ...(input.after !== undefined && { after: input.after }) }, { expect: row.$.revision });
}

export const undoRun = operation({
  id: "alphaino.undo-run",
  feature: "alphaino.undo-run",
  does: "reach",
  agent: "asks",
  name: { zh: "撤销一个回答带来的全部修改", en: "Take back all changes of one answer" },
  what: undoSteps.what,
  input: undoSteps.input,
  output: undoSteps.output,
  refuses: undoSteps.refuses,
  says: undoSteps.says,
  example: undoSteps.example,
});

export const sendQuestion = operation({
  id: "alphaino.send-question",
  feature: "alphaino.program",
  does: "reach",
  agent: "may",
  uses: [workers],
  name: { zh: "把问题发给模型", en: "Send a question to the model" },
  what: {
    zh: "只由处理请求的运行自己调用：把本人确认过的问题和要读的内容交给所选模型，每次运行只发一次。",
    en: "Called only by the run that works on a request: hands the confirmed question and what is read for it to the chosen model, once for each run.",
  },
  input: shape({ request: key("request"), run: key("run") }),
  says: (_, language) => language === "zh" ? "把问题发给模型" : "Send the question to the model",
  refuses: { over: refusals.over },
});

export const answerLength = setting({
  id: "alphaino.answer-length", feature: "alphaino.instructions", for: "person", level: "main", agent: "may", at: "agents/answers", order: 10,
  type: one({ "as-needed": { zh: "按需要", en: "As needed" }, short: { zh: "简短", en: "Short" }, thorough: { zh: "详细", en: "Thorough" } }), normal: "as-needed",
  name: { zh: "回答详略程度", en: "Answer length" },
  what: { zh: "为 AlphainO 设定默认回答长度（按需要、简短或详细）。若单次提问中明确指定了篇幅要求，以提问中的要求为准。", en: "Sets the default length for AlphainO's responses (As needed, Short, or Thorough). Explicit length instructions inside a question always take priority." },
  words: [
    { zh: "回答 长度 简短 详细 啰嗦", en: "answer length short long verbose" },
    { zh: "AlphainO 回答太长", en: "answers are too long" },
  ],
  says: {
    "as-needed": { zh: "AlphainO 的回答{该长则长，该短则短}。", en: "AlphainO answers {as long as the question needs}." },
    short: { zh: "AlphainO 的回答{尽量简短}。", en: "AlphainO answers {briefly}." },
    thorough: { zh: "AlphainO 的回答{尽量详细}。", en: "AlphainO answers {thoroughly}." },
  },
});
export const instructions = setting({
  id: "alphaino.instructions", feature: "alphaino.instructions", for: "person", private: true, level: "main", agent: "may", at: "agents/answers", order: 20,
  type: { ...text(limits.instructions), multiline: true, placeholder: { zh: "例如：用中文回答，先说结论。", en: "For example: answer in English, the conclusion first." } }, normal: "",
  name: { zh: "给 AlphainO 的说明", en: "Instructions for AlphainO" },
  what: { zh: "指定 AlphainO 回答时使用的语言、内容顺序等要求。这些说明仅用于私密对话，不会发送到共享对话。", en: "Specify how AlphainO should respond, including the language and the order of information. These instructions apply only to private chats and are never sent to shared chats." },
  words: [
    { zh: "提示词 说明 要求 语气 角色 自定义", en: "prompt instructions tone custom" },
    { zh: "每次都要重复同样的要求", en: "have to repeat the same request" },
  ],
  says: {
    none: { zh: "回答我之前，AlphainO {没有要先读的说明}。", en: "AlphainO {has no instructions} to read before it answers me." },
    some: { zh: "回答我之前，AlphainO 先读{我写的说明}。", en: "Before it answers me, AlphainO reads {my instructions}." },
  },
});

export const enterSends = setting({
  id: "alphaino.enter-sends", feature: "alphaino.chat", for: "device", level: "advanced", agent: "may", at: "agents/chat", order: 10, type: flag(), normal: true,
  name: { zh: "按回车键发送", en: "Enter key sends message" },
  what: { zh: "开启后按回车发送、Shift 加回车换行，关闭后用 Mod 加回车发送；触屏键盘上的回车始终换行。", en: "When enabled, Enter sends and Shift with Enter starts a new line; otherwise use Mod with Enter to send, and on a touch keyboard Enter always starts a new line." },
  words: [{ zh: "回车 发送 换行 对话 键盘", en: "enter send message line break chat keyboard" }],
  says: { on: { zh: "在这台设备的对话中，按回车{发送消息}。", en: "On this device, Enter in a chat {sends the message}." }, off: { zh: "在这台设备的对话中，按回车{换行}。", en: "On this device, Enter in a chat {starts a new line}." } },
});

/** A passage that a question is about. `place` and `words` come from the handle of the question, so the mark is found again after an edit, a restart and in a pane that opens later. */
export interface AskedPassage { readonly path: string; readonly place: string; readonly words: string }
/** Marks passages in every open pane of their notes, in every window, until the function that comes back is called. What can't be found for certain is not marked. */
export interface AskedPassages { mark(passages: readonly AskedPassage[]): () => void }

/** Without an input: Obsidian writes that into the layout of the vault, and which private chat stands there is nobody else's business. The device remembers it. */
export const chatView = view({
  id: "alphaino.chat", feature: "alphaino.chat", name: { zh: "AlphainO", en: "AlphainO" }, icon: "orbit-agent", place: "side", rank: 25,
});

export const driverGift = give(drivers, { id: "alphaino.driver", feature: "alphaino.program", data: { agent: BUILT_IN, sends: sendQuestion } });
export const sourcesGift = give(belowAnswer, { id: "alphaino.sources", feature: "alphaino.answer-sources", data: { order: 10 } });

export const alphainoModule = contract({
  id: "alphaino",
  name: { zh: "AlphainO", en: "AlphainO" },
  what: {
    zh: "Orbit 自带的 Agent：读取提问处的内容，经所选模型写出回答。",
    en: "The agent that lives in Orbit: reads what the question is about and writes the answer through the chosen model.",
  },
  collections: [chats, nexts, readings, turns],
  reads: [answers, drafts, messages, requests],
  uses: [privateFiles],
  operations: { addAnswer, clearNext, createQuestion, deleteChat, getChat, getSources, keepReading, listChats, openChat, openNew, restoreChat, sendQuestion, setNext, undoRun, updateChat },
  skill: {
    zh: "用 alphaino.list-chats 查找对话，用 alphaino.get-chat 读取。只有本人能发起团队对话，其他成员只能阅读。不要把私密对话、说明或附件复制到共享位置。",
    en: "Use alphaino.list-chats to find chats and alphaino.get-chat to read them. Only the member can start a team chat; teammates can read it. Never copy private chats, instructions or attachments into shared places.",
  },
  settings: [answerLength, enterSends, instructions],
  gives: [
    way("menu", openNew, { id: "alphaino.ask-here", at: "editor", group: "open", icon: "orbit-agent", direct: true, menuOrder: 30 }), way("menu", openNew, { id: "alphaino.ask-note", at: "file", group: "open", icon: "orbit-agent", direct: true, menuOrder: 30 }),
    give(noteMarks, { id: "alphaino.asked-about", feature: "alphaino.kept-passage", data: { order: 40, modes: ["live", "source"] } }),
    chatView, driverGift,
    give(eraseDependents, { id: "alphaino.erase-chat-dependents", feature: "store.erase-private", data: { of: chats.id } }),
    give(eraseCopies, {
      id: "alphaino.erase-copies",
      feature: "store.erase-copies",
      data: { collections: [nexts.id], label: { en: "Next question attachments", zh: "下一个问题的附件" } },
    }),
    give(eraseDependents, { id: "alphaino.erase-turn-dependents", feature: "store.erase-private", data: { of: turns.id } }),
    command(openChat), command(openNew, { needs: "note", icon: "orbit-agent" }), way("ribbon", openChat, { id: "alphaino.ribbon", icon: "orbit-agent" }), sourcesGift,
  ],
});
