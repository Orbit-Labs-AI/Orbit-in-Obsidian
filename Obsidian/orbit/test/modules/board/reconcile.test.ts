import { deepStrictEqual, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { Board } from "../../../src/modules/board/view/board.ts"
import { dayWords, lineOf } from "../../../src/modules/board/view/words.ts"
import { projects as projectRecords } from "../../../src/contracts/project.ts"
import { tasks as taskRecords } from "../../../src/contracts/task.ts"
import { state, type Surface } from "../../../src/ui/index.ts"
import type { Screen, Stay } from "../../../src/kernel/index.ts"
import { around } from "./stand.ts"
import { data, reading, recordOf } from "./world.ts"

test("a task awaiting acceptance names who accepts it, or says you when it is yours", { tags: ["board.accepts"] }, () => {
  const { items } = reading(data("ugly"), "linche")
  const item = items.find(one => one.status === "in-review")!
  const fake = (me: string) => ({ stay: { me }, today: { value: "2026-12-29" }, personOf: (id: string) => `Name(${id})` }) as unknown as Board
  const mine = lineOf(fake(item.acceptor!), item)
  deepStrictEqual([mine?.state, mine?.label[1]], ["in-review", "Waits for you to accept"])
  const theirs = lineOf(fake("someone-else"), item)
  deepStrictEqual([theirs?.state, theirs?.label[1]], ["in-review", `Waits for Name(${item.acceptor}) to accept`])
})

test("board updates today at midnight and on window focus so overdue, today and tomorrow recalculate", { tags: ["board.day-change"] }, () => {
  let now = new Date(2026, 11, 29, 23, 59, 0, 0).getTime()
  const scheduled: { ms: number; run: () => void }[] = []
  const listeners = new Map<string, Set<() => void>>()
  const win = {
    addEventListener(type: string, fn: () => void) { const set = listeners.get(type) ?? new Set(); set.add(fn); listeners.set(type, set) },
    removeEventListener(type: string, fn: () => void) { listeners.get(type)?.delete(fn) },
  }
  const dueTask = recordOf({ id: "day-1", title: "Ship release", status: "todo", due: "2026-12-30" }, { agents: [], workspace: { me: "ada", solo: true } })
  const surface = {
    stay: {
      me: "ada", workspace: { kind: "solo", name: "" },
      get: () => undefined, all: () => [],
      wrote: () => undefined,
      live: (col: unknown, _q: unknown, cb: (rows: unknown[]) => void) => {
        if (col === taskRecords) cb([dueTask])
        else if (col === projectRecords) cb([])
        return () => {}
      },
      answer: () => () => {},
      rights: () => () => {}, signal: new AbortController().signal,
      items: () => () => {},
      on: () => () => {},
      leaving: () => {},
      call: async () => ({ out: {} }),
      may: () => ({ yes: true }),
    },
    life: {
      effect: (fn: () => void) => { fn() },
      seen: () => {},
      own: () => {},
      after: (ms: number, run: () => void) => { scheduled.push({ ms, run }); return () => {} },
      on: (target: typeof win, type: string, fn: () => void) => { target.addEventListener(type, fn); return () => target.removeEventListener(type, fn) },
    },
    ground: {
      host: { keep: { read: () => null, write: () => true }, language: state("en") },
      clock: { now: () => now },
      win: state(win),
    },
    screen: { el: {}, input: undefined, pressed: () => undefined, title() {} },
  } as unknown as Surface<Screen, Stay>

  const board = new Board(surface, "dev-1", around)
  const item = () => board.tasks.value!.byKey.get("task:day-1" as never)!
  strictEqual(board.today.peek(), "2026-12-29")
  deepStrictEqual(dayWords(item().due!, board.today.peek()), ["明天", "Tomorrow"])
  strictEqual(item().overdue, false)
  strictEqual(board.counts.value.chips["overdue"], 0)
  strictEqual(scheduled.length, 1)

  now += 2 * 60_000
  scheduled.pop()!.run()
  strictEqual(board.today.peek(), "2026-12-30")
  deepStrictEqual(dayWords(item().due!, board.today.peek()), ["今天", "Today"])
  strictEqual(item().overdue, false)
  strictEqual(board.counts.value.chips["overdue"], 0)

  now += 24 * 60 * 60_000
  for (const fn of listeners.get("focus") ?? []) fn()
  strictEqual(board.today.peek(), "2026-12-31")
  deepStrictEqual(dayWords(item().due!, board.today.peek()), ["昨天", "Yesterday"])
  strictEqual(item().overdue, true)
  strictEqual(board.counts.value.chips["overdue"], 1)
})
