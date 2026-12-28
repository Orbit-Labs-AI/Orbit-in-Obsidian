import { createProject } from "../../../../src/contracts/project.ts"
import { cancelTask, createTask, finishTask, submitTask, tasks, updateTask, type TaskKey } from "../../../../src/contracts/task.ts"
import type { Orbit } from "../../../../src/kernel/index.ts"
import type { Data, Raw } from "../world.ts"

const AT_ONCE = 500

export async function fill(orbit: Orbit, data: Data, me: string) {
  const { me: caller } = orbit, keys = new Map<string, TaskKey>(), projects = new Map<string, string>(), agents = new Map(data.agents.map(one => [one.id, one])), people = new Map(data.people.map(one => [one.id, one.id === data.workspace.me ? me : one.name]))
  for (const one of data.projects) projects.set(one.id, (await caller.call(createProject, { name: one.name })).out.project)
  const usable = data.tasks.filter(one => (one.kind ?? "task") === "task"), known = new Set(usable.map(one => one.id)), closed = (one: Raw) => one.status === "done" || one.status === "canceled"
  const make = async (one: Raw) => {
    const agent = one.owner ? agents.get(one.owner) : undefined, assignees = !one.owner ? [] : agent ? [{ to: "agent", person: people.get(agent.of) ?? me, agent: agent.name }] : [{ to: "person", person: people.get(one.owner) ?? one.owner }]
    const { out } = await caller.call(createTask, {
      title: one.title, status: one.status === "in-review" || closed(one) ? "todo" : one.status, assignees, ...one.priority && { priority: one.priority }, ...one.labels && { tags: one.labels }, ...one.start && { start: one.start }, ...one.due && { due: one.due },
      ...one.project && { project: projects.get(one.project) }, ...one.parent && keys.has(one.parent) && { parent: keys.get(one.parent) },
    } as never)
    keys.set(one.id, out.tasks[0]!)
  }
  for (let left = usable; left.length;) {
    const now = left.filter(one => !one.parent || !known.has(one.parent) || keys.has(one.parent))
    await Promise.all(now.map(make))
    left = left.filter(one => !now.includes(one))
  }
  for (const one of usable) {
    const key = keys.get(one.id)!, before = (one.blockedBy ?? []).flatMap(id => keys.get(id) ?? [])
    if (before.length && !closed(one)) await caller.call(updateTask, { tasks: [key], set: { prerequisites: { add: before } } })
    if (one.status === "in-review") await caller.call(submitTask, { tasks: [key] })
  }
  for (const [status, by] of [["canceled", cancelTask], ["done", finishTask]] as const) {
    const all = usable.filter(one => one.status === status).map(one => keys.get(one.id)!).reverse()
    for (let at = 0; at < all.length; at += AT_ONCE) {
      const some = all.slice(at, at + AT_ONCE), expect = some.map(key => caller.get(tasks, key)!.$.revision)
      await caller.call(by, { tasks: some }, { expect, ...by === finishTask && { press: orbit.press() } })
    }
  }
  return keys
}
