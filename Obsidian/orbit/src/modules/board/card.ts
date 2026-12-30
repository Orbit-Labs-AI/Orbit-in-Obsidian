import { createMemberNote, type BoardView } from "../../contracts/board.ts"
import type { CardLine } from "../../contracts/identity.ts"
import type { Eye } from "../../kernel/index.ts"

const openOf = (assignees: string[]) => ({ layout: "list" as const, ...assignees.length && { filters: { assignees } } })

/** What is still open in somebody's hands, counted as the board shows it. Alone there is no filter by person: whatever is open is mine. */
export const openTasks = (count: (eye: Eye, view: BoardView) => Promise<number>, alone: boolean): CardLine => ({
  async line({ person, ids, agent }, eye) {
    const all = alone && agent === null
    const each = await Promise.all((all ? ids.slice(0, 1) : ids).map(async id => {
      const one = all ? [] : [agent === null ? id : `${id}/${agent}`]
      return { one, open: await count(eye, openOf(one)) }
    }))
    const held = each.filter(({ open }) => open > 0), [only] = held
    if (!only) return !alone && agent === null ? { says: { en: "Open board", zh: "打开看板" }, input: { person } } : null
    const view = openOf(held.flatMap(({ one }) => one)), open = held.length === 1 ? only.open : await count(eye, view)
    return { says: { zh: `${open} 项未完成的任务`, en: open === 1 ? "1 open task" : `${open} open tasks` }, input: { view } }
  },
})

export const memberNote: CardLine = {
  async line({ person, name, agent }) {
    return agent === null ? { says: createMemberNote.name, input: { person, name } } : null
  },
}
