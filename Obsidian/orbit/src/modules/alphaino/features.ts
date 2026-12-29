import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"alphaino.answer-sources","zh":"看到回答依据了什么","en":"See what an answer rests on","what":"A sentence links to the passage it comes from, and below the answer stands everything that was read, and what of it has changed since.","platforms":"all"},
  {"id":"alphaino.attach","zh":"把文件、图片或段落交给对话","en":"Give files, pictures or passages to a chat","what":"Attach what is in the vault or bring something in, and read before sending what the chosen model can't use.","platforms":{"phone":"another way: the button opens the phone's own choice of photos and files"}},
  {"id":"alphaino.chat","zh":"与 AlphainO 对话","en":"Chat with AlphainO","what":"Ask in a page of its own, read the answer as it grows, and go on where one stopped.","platforms":"all"},
  {"id":"alphaino.chat-list","zh":"找到、改名和删除对话","en":"Find, rename and delete chats","what":"All chats by their last day, with the ones that work or wait for me on top.","platforms":"all"},
  {"id":"alphaino.correct","zh":"在它工作时改问","en":"Ask differently while it works","what":"A question written meanwhile waits for its turn. To have it answered now, stop the one at work first: what was changed stays and can be taken back.","platforms":"all"},
  {"id":"alphaino.follow-devices","zh":"在另一台设备上继续对话","en":"Go on with a chat on another device","what":"Where private records can reach my other devices, my chats go on there and say which answer hasn't arrived yet. Nobody else has them.","solo":"changed: Obsidian Sync carries them; a Git backup only if I include them. In a team that shares its vault through Obsidian Sync they stay on this device","platforms":"all"},
  {"id":"alphaino.instructions","zh":"规定 AlphainO 怎样回答","en":"Say how AlphainO answers","what":"Instructions of my own and the length of answers, read before every question.","platforms":"all"},
  {"id":"alphaino.keep-unfinished","zh":"留下没写完的回答","en":"Keep an answer that wasn't finished","what":"When I stop it, or it breaks off, the words stay until I keep them as my own, throw them away or let it go on.","platforms":"all"},
  {"id":"alphaino.live-answer","zh":"看着回答写出来","en":"Watch an answer being written","what":"Read the words as the provider sends them. Close the note or the chat and open it again: the words are there and nothing is asked twice.","platforms":"all"},
  {"id":"alphaino.model-choice","zh":"为一段对话选择模型和思考档位","en":"Choose model and thinking level for a chat","what":"Each chat keeps its own choice until I change it.","platforms":"all"},
  {"id":"alphaino.program","zh":"不装别的程序也有 Agent","en":"Have an agent without another program","what":"AlphainO works inside Orbit, on the phone too, and goes on after a restart from what was saved.","platforms":"all"},
  {"id":"alphaino.undo-run","zh":"一次撤销一个回答带来的全部修改","en":"Take back all changes of one answer","what":"One click takes back what still stands as the agent left it, says what stayed and why, and one more click brings it back.","platforms":"all"},
  {"id":"alphaino.use-answer","zh":"把回答用到笔记里","en":"Use an answer in a note","what":"On explicit reuse of an existing answer, insert a copy at the cursor, post it as a comment on a passage or create a new note. Do not send the question again.","platforms":"all"},
] as const satisfies readonly Feature<"alphaino">[];
