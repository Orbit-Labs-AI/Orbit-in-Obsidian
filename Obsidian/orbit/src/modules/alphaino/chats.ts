import type { MayChange } from "../../contracts/access.ts";
import { BUILT_IN, cannot, isActive, requests } from "../../contracts/agent.ts";
import {
  answerOf, chatOf, chatRefusals, chats, inChat, isTeamTurn, keepReading, limits, memberChat, NEW, nextOf, nexts, readingOf, readings, teamTurnOf, turns, updateChat,
  type alphainoModule, type Chat, type ChatKey, type clearNext, type getChat, type setNext, type Turn, type TurnKey,
} from "../../contracts/alphaino.ts";
import { answers } from "../../contracts/answer.ts";
import { holdsSecret } from "../../shared/secret.ts";
import { digest, Refusal, type Act, type By, type Eye, type Implementation, type Look, type Of, type Rec, type Speaker, type Tx } from "../../kernel/index.ts";

type Handlers = Pick<Implementation<typeof alphainoModule>["operations"],
  "addAnswer" | "clearNext" | "createQuestion" | "deleteChat" | "getChat" | "keepReading" | "listChats" | "restoreChat" | "setNext" | "updateChat">;
type Reading = Of<typeof keepReading.input>;

const missing = () => new Refusal("missing", { zh: "找不到这条记录。", en: "The record is not here." });
const refuse = (code: keyof typeof chatRefusals) => new Refusal(code, chatRefusals[code]);
const allowed = { yes: true } as const;
const readOnly = { yes: false, code: "not-allowed", says: { zh: "只有发起人可以修改这段团队对话。", en: "Only the member who started this team chat can change it." } } as const;

function ownsChat(chat: Chat, by: By): boolean {
  return memberChat(chat) && chat.member === by.person && (!by.agent || by.agent.id === BUILT_IN);
}

export const mayChangeChat: MayChange<typeof chats> = (change, by) => {
  if (change.is === "create") return !change.set.member || !by.agent && !by.solo && change.set.member === by.person ? allowed : readOnly;
  const chat = change.before;
  if (chat.$.private) return allowed;
  if (!ownsChat(chat, by) || change.is === "change" && change.field === "member" && change.new !== chat.member) return readOnly;
  return allowed;
};

export const mayChangeTurn: MayChange<typeof turns, typeof chats> = (change, by) => {
  if (change.is !== "create") {
    if (change.before.$.private) return allowed;
    if (change.before.$.made.by?.person !== by.person || change.is === "change" && change.field === "chat" && change.new !== change.before.chat) return readOnly;
  }
  const chat = change.is === "create" ? change.set.chat : change.before.chat;
  const parent = chat && change.other(chats, chat, "restoring");
  if (!parent) return readOnly;
  if (parent === "new" || parent.before.$.private) return change.is === "create" ? allowed : readOnly;
  return ownsChat(parent.before, by) ? allowed : readOnly;
};

const letters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function titleOf(words: string): string {
  let line = "";
  for (const [source] of words.matchAll(/[^\r\n]+/g)) {
    line = source.trim().slice(0, 2_000)
      .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^[\s#>*+-]+|[*_`]/g, "").trim();
    if (line) break;
  }
  if (!line) line = words.trim();
  let count = 0, end = 0;
  for (const { index, segment } of letters.segment(line)) {
    if (++count > limits.title || index + segment.length > 200) return line.slice(0, end).trimEnd() + "…";
    if (count < limits.title && index + segment.length < 200) end = index + segment.length;
  }
  return line;
}

function current(look: Look, chat: ChatKey, writing?: { member: string | null }): Chat {
  const row = look.get(chats, chat);
  if (row?.$.private && !writing?.member) return row;
  if (row && memberChat(row) && (!writing || row.member === writing.member)) return row;
  if (writing && !writing.member && look.deleted(chats, chat)?.$.private) throw refuse("deleted");
  throw missing();
}

function idle(look: Look, chat: ChatKey): void {
  for (const row of look.all(requests)) {
    if (!isActive(row.state)) continue;
    const on = row.on[0];
    if (on?.startsWith("turn:") && look.get(turns, on as TurnKey)?.chat === chat) throw refuse("at-work");
  }
}

const changed = () => new Refusal("changed", { zh: "对话里有了新内容，没有撤销。", en: "The chat has new content. Nothing was undone." });

async function checkUndo(act: Act, eye: Eye): Promise<void> {
  for (const change of act.do) {
    const chat = change.in === chats.id ? change.id as ChatKey
      : change.in === turns.id ? eye.get(turns, change.id as TurnKey)?.chat : null;
    if (!chat) continue;
    const row = eye.get(chats, chat);
    if (!row) continue;
    idle(eye, chat);
    if (change.in === chats.id && (change.made || act.op === "alphaino.restore-chat" || act.op === "alphaino.delete-chat") &&
      row.$.last.act !== act.act) throw changed();
    if (change.in === turns.id && change.made) {
      for (const turn of eye.all(turns)) if (turn.after === change.id) throw changed();
    }
  }
}

function visibility(restore: boolean): Handlers["deleteChat"] {
  const check = (look: Look, chat: ChatKey) => {
    if (!restore) return current(look, chat, { member: null });
    if (look.get(chats, chat)?.$.private) throw refuse("not-deleted");
    const row = look.deleted(chats, chat);
    if (!row?.$.private) throw missing();
    return row;
  };
  return {
    checkUndo,
    async look({ chat }, eye) { check(eye, chat); },
    do(tx, { chat }) {
      check(tx.visible, chat);
      if (restore) tx.restore(chats, chat);
      else {
        idle(tx, chat);
        tx.delete(chats, chat);
      }
    },
  };
}

function chronological(a: Turn, b: Turn): number {
  const x = a.$.made, y = b.$.made;
  return x.n - y.n || (x.act < y.act ? -1 : x.act > y.act ? 1 : 0);
}

export function inOrder(rows: readonly Turn[]): readonly Turn[] {
  const ordered = [...rows].sort(chronological);
  const under = new Map<TurnKey, Turn[]>();
  for (const row of ordered) if (!row.after) under.set(row.turn, []);
  const top = [];
  for (const row of ordered) {
    const answers = row.after && under.get(row.after);
    if (answers) answers.push(row);
    else top.push(row);
  }
  return top.flatMap(row => [row, ...under.get(row.turn) ?? []]);
}

async function readChat({ chat, budget = 12_000, before }: Of<typeof getChat.input>, eye: Eye): Promise<Of<typeof getChat.output>> {
  const start = current(eye, chat);
  const all = inOrder([...eye.all(turns)].filter(turn => inChat(turn, start)));
  const end = before ? all.findIndex(item => item.turn === before) : all.length;
  if (end < 0) throw missing();
  let left = end, room = budget;
  while (left && room > 0 && end - left < 10_000) {
    const size = all[left - 1]!.words.length;
    if (left < end && size > room) break;
    left--;
    room -= size;
  }
  const page = all.slice(left, end);
  const bodies = await eye.texts(turns, page.map(item => item.turn), "words");
  const row = current(eye, chat);
  const shown = page.map(item => {
    const text = bodies.get(item.turn);
    if (text === undefined || eye.get(turns, item.turn)?.$.revision !== item.$.revision) throw missing();
    const words = text.length > budget ? text.slice(0, budget).replace(/[\uD800-\uDBFF]$/, "") : text;
    return {
      turn: item.turn, after: item.after, at: item.$.made.at ?? null, words, cut: text.length - words.length,
      about: item.about, files: item.files, whole: item.whole,
    };
  });
  return { title: row.title, model: row.model, thinking: row.thinking, about: row.about, turns: shown, left };
}

const notAllowed = () => new Refusal("not-allowed", keepReading.refuses["not-allowed"]);
const recording = new WeakMap<By, Set<Reading>>();

export async function keepSources(caller: Speaker, input: Reading): Promise<void> {
  const exact = keepReading.input.check(input, "reading");
  const active = recording.get(caller.by) ?? new Set<Reading>();
  recording.set(caller.by, active);
  active.add(exact);
  try { await caller.call(keepReading, exact); }
  finally { active.delete(exact); }
}

function nextState(row: Rec<typeof nexts> | undefined) {
  return { about: row?.about ?? [], files: row?.files ?? [], model: row?.model ?? null, thinking: row?.thinking ?? null };
}

function nextVersion(row: Rec<typeof nexts> | undefined) {
  return row ? digest(JSON.stringify(nextState(row))) : null;
}

function changeNext(tx: Tx, me: string, input: Of<typeof setNext.input> | Of<typeof clearNext.input>) {
  const { chat, after } = input;
  if (tx.by.person !== me) throw missing();
  if ("about" in input && chat !== NEW) current(tx.visible, chat as ChatKey, { member: null });
  const key = nextOf(chat), had = tx.get(nexts, key);
  if (had && tx.by.agent && had.$.last.by?.agent?.id !== tx.by.agent.id && !tx.readPrivate()) throw notAllowed();
  if (after !== undefined && after !== nextVersion(had)) throw changed();
  if (!("about" in input)) {
    if (had) tx.delete(nexts, key);
  } else {
    const { about, files, model, thinking } = input;
    const value = { about, files, ...(model !== undefined && { model }), ...(thinking !== undefined && { thinking }) };
    if (had) tx.change(nexts, key, value);
    else if (about.length || files.length || model || thinking) tx.create(nexts, value, { key });
  }
  return { back: { chat, ...nextState(had), after: nextVersion(tx.get(nexts, key)) } };
}

export function chatHandlers(me: string, team = false): Handlers {
  return {
    createQuestion: {
      checkUndo,
      async look({ words }) { return digest(words); },
      do(tx, { chat, turn: given, share, words, about = [], names = [], files = [], model, thinking }, wordsDigest: string) {
        if (tx.by.person !== me) throw missing();
        if (!words.trim()) throw refuse("empty");
        const shared = share !== undefined;
        if (shared && (!team || me === "me" || !share.trim() || tx.by.agent || given || names.length || files.length || about.length || model || thinking || holdsSecret(words)) ||
          given && isTeamTurn(given)) throw refuse("audience");
        const scope = { member: shared ? me : null };
        if (chat) current(tx.visible, chat, scope);
        const turn = shared ? teamTurnOf(me, share) : given;
        const had = turn && tx.visible.get(turns, turn);
        if (had) {
          if (had.$.private === shared || had.after || !had.chat || had.chat !== (chat ?? chatOf(had.turn)) ||
            had.words.length !== words.length || had.wordsDigest !== wordsDigest ||
            JSON.stringify([had.about, had.names, had.files]) !== JSON.stringify([about, names, files])) throw refuse("taken");
          if (!inChat(had, current(tx.visible, had.chat, scope))) throw refuse("taken");
          return { chat: had.chat, turn: had.turn };
        }
        if (turn && tx.fate(turns, turn) === "deleted") throw refuse("taken");
        const made = tx.create(turns, { chat: chat ?? null, words, wordsDigest, names, about, files, whole: true }, { private: !shared, ...(turn && { key: turn }) });
        if (chat) {
          tx.change(chats, chat, { last: made });
          return { chat, turn: made };
        }
        const key = chatOf(made);
        if (tx.fate(chats, key) !== "unknown") throw refuse("taken");
        tx.create(chats, { ...scope, title: titleOf(words), about, last: made, model: model ?? null, thinking: thinking ?? null }, { key, private: !shared });
        tx.change(turns, made, { chat: key });
        return { chat: key, turn: made };
      },
    },
    addAnswer(tx, { request, words, whole }) {
      const row = tx.get(requests, request), by = tx.by.agent;
      if (tx.by.person !== me || by?.id !== BUILT_IN || !row?.run || by.session !== row.run) throw refuse("not-yours");
      const on = row.on[0];
      const question = on?.startsWith("turn:") && tx.visible.get(turns, on as TurnKey);
      if (!question || !question.chat || question.after) throw missing();
      const { chat, turn: after } = question, shared = !question.$.private;
      const parent = current(tx.visible, chat, { member: shared ? me : null });
      if (!inChat(question, parent) || shared && (!team || row.from)) throw refuse("not-yours");
      if (shared && holdsSecret(words)) throw refuse("secret");
      const turn = answerOf(request), had = tx.visible.get(turns, turn);
      if (had && inChat(had, parent) && had.request === request && had.after === after && had.chat === chat) return { turn, already: true };
      if (had || tx.fate(turns, turn) === "deleted") throw cannot("over");
      const kept = tx.get(answers, request);
      if ((row.state !== "publishing" && row.state !== "failed" && row.state !== "stopped") ||
        kept?.state !== "writing" || kept.agent.id !== by.id || kept.agent.session !== row.run ||
        kept.text !== words || kept.whole !== whole || shared && (kept.drew || !whole || row.state !== "publishing")) throw cannot("over");
      if (!words.trim()) throw refuse("empty");
      tx.create(turns, { chat, after, words, whole, request, names: [], about: [], files: [] }, { key: turn, private: !shared });
      tx.change(chats, chat, { last: turn });
      return { turn, already: false };
    },
    updateChat(tx, { chat, title, ...choice }) {
      current(tx.visible, chat, { member: null });
      if (title !== undefined && !title.trim()) throw new Refusal("empty", updateChat.refuses.empty);
      tx.change(chats, chat, { ...choice, ...(title !== undefined && { title: title.trim() }) });
    },
    deleteChat: visibility(false),
    restoreChat: visibility(true),
    listChats({ words, limit = 50, after }, eye) {
      const filter = words?.trim().toLowerCase();
      const found = new Map<ChatKey, { chat: ChatKey; member?: string; title: string; last: string; turns: number }>();
      for (const row of eye.all(chats)) if ((row.$.private || team && memberChat(row)) && (!filter || row.title.toLowerCase().includes(filter))) {
        found.set(row.chat, { chat: row.chat, ...row.member && { member: row.member }, title: row.title, last: row.$.made.at ?? "", turns: 0 });
      }
      for (const row of eye.all(turns)) {
        const summary = row.chat && found.get(row.chat);
        if (!summary || !inChat(row, current(eye, summary.chat))) continue;
        summary.turns++;
        const at = row.$.made.at;
        if (at && summary.last < at) summary.last = at;
      }
      const rows = [...found.values()].sort((a, b) => a.last !== b.last ? (a.last < b.last ? 1 : -1) : a.chat < b.chat ? -1 : 1);
      const start = after ? rows.findIndex(row => row.chat === after) + 1 : 0;
      if (after && !start) throw missing();
      const page = rows.slice(start, start + limit);
      return { chats: page, next: start + limit < rows.length ? page.at(-1)!.chat : null };
    },
    getChat(input, eye) {
      if (!team && !eye.get(chats, input.chat)?.$.private) throw missing();
      return readChat(input, eye);
    },
    keepReading: {
      async checkUndo() { throw notAllowed(); },
      async look(input, eye) {
        if (eye.by.person !== me || eye.by.agent || ![...recording.get(eye.by) ?? []].some(allowed => JSON.stringify(allowed) === JSON.stringify(input))) throw notAllowed();
      },
      do(tx, { request, sources, left, earlier }) {
        const key = readingOf(request), saved = tx.get(readings, key);
        if (saved) {
          if (saved.$.private && saved.left === left && saved.earlier === earlier && JSON.stringify(saved.sources) === JSON.stringify(sources)) return;
          throw notAllowed();
        }
        const row = tx.get(requests, request);
        if (!row) throw missing();
        if (!isActive(row.state) || tx.get(turns, answerOf(request))) throw notAllowed();
        tx.create(readings, { sources, left, earlier }, { key, private: true });
      },
    },
    clearNext(tx, input) { return changeNext(tx, me, input); },
    setNext(tx, input) { return changeNext(tx, me, input); },
  };
}
