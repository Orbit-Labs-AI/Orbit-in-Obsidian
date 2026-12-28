import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"message.agent-reads","zh":"Agent 看消息板","en":"An agent reads the board","what":"An agent lists and reads the messages written to it and by it, by words, item and time; its person sees all of his own.","level":"advanced"},
  {"id":"message.archive","zh":"归档看过的消息","en":"Put read messages away","what":"A message that was read stays in place until I leave, goes to the archive, and can be marked unread again; the inbox shows the same, and each agent has its own mark."},
  {"id":"message.ask-people","zh":"请人回复","en":"Ask people to reply","what":"Name the people whose reply I wait for, see who has not replied, and end the waiting.","solo":"hidden"},
  {"id":"message.block","zh":"笔记里的消息列表","en":"Messages in a note","what":"A block in a note lists the reader’s own messages about a matter, and a click opens one.","solo":"changed: no recipients"},
  {"id":"message.board","zh":"看消息板","en":"Read the message board","what":"Messages of my agents by day, unread first, opened in place with their whole text, the items they are about and the talk below; what I wrote and earlier messages stand folded.","solo":"changed: my agents only"},
  {"id":"message.co-senders","zh":"共同发送者","en":"Co-senders","what":"Name others who send a message with me; each stands as a sender once he has said so himself.","solo":"hidden","level":"advanced"},
  {"id":"message.find","zh":"查找消息","en":"Find messages","what":"Find messages by words, by the item they are about, and also those that no longer stand on the board.","solo":"changed: words only"},
  {"id":"message.for-agents","zh":"只给 Agent 的消息","en":"Messages for agents only","what":"A message for agents stands on their person’s board without disturbing him, and starts no agent."},
  {"id":"message.got-it","zh":"知道了","en":"Got it","what":"Tell the sender with one click that I have taken note; that I have read something stays my own affair.","solo":"hidden"},
  {"id":"message.in-inbox","zh":"收件箱里的消息","en":"Messages in the inbox","what":"Messages, reports and announcements that concern me stand in the inbox, with the way to the board.","solo":"changed: reports of my agents and Orbit’s messages"},
  {"id":"message.old-messages","zh":"旧版的消息","en":"Messages of earlier versions","what":"Every notice of dev.23 and earlier and every report in Personal can be read as history; where the old files don’t say whether a person or an agent was meant, it says so and tells nobody.","level":"advanced"},
  {"id":"message.once","zh":"同一次发送只有一条消息","en":"One sending, one message","what":"Sending the same again after an error, a crash or on another device gives the same message; other content under that sending is refused and names what differs.","level":"advanced"},
  {"id":"message.outcome","zh":"消息发出后怎样了","en":"What became of a message","what":"The sender learns that a message was posted, was there already or was refused and why; never that somebody has read it."},
  {"id":"message.recipients","zh":"选择收件人","en":"Choose recipients","what":"Choose the agents a message is for by name; those asked with @ in the same text are added.","solo":"changed: my own agents"},
  {"id":"message.report","zh":"Agent 的报告","en":"Report of an agent","what":"My agent tells me what it has done, with the notes, tasks and decisions I should look at."},
  {"id":"message.shown-until","zh":"消息显示到哪天","en":"How long a message is shown","what":"A message stands on the board for 30 days or for 1 to 90 as its writer says; after that it is found by search and links.","level":"advanced"},
  {"id":"message.waiting","zh":"谁在等谁","en":"Who waits for whom","what":"Above the days stand what waits for me and what I wait for, in the words and with the buttons of the requests themselves.","solo":"changed: only me and my agents"},
  {"id":"message.with-context","zh":"消息和它说的事","en":"A message and what it is about","what":"Read a message whole, with the present name of every note, task and decision it is about, or why it can’t be shown."},
  {"id":"message.withdraw","zh":"撤回消息","en":"Withdraw a message","what":"Its author takes a message back: it goes from the board, and the requests sent with it are stopped, also those that arrive later."},
  {"id":"message.write","zh":"写消息","en":"Write a message","what":"I write to my agents, or an agent to me, in full Markdown with an optional title; the draft survives, and a message starts no agent.","solo":"changed: to my own agents, or from them to me"},
] as const satisfies readonly Feature<"message">[];
