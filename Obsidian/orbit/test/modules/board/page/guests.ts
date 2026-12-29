import { boardLayouts } from "../../../../src/contracts/board.ts"
import { mapLayout, planeLayout } from "../../../../src/contracts/graph.ts"
import { contract, give, implement, type Draw, type Module } from "../../../../src/kernel/index.ts"
import { seatOf } from "../../../../src/modules/graph/seat.ts"
import { list, mount } from "../../../../src/ui/index.ts"

/** The stay that each drawing was given, in the order in which they began. */
export const stays: AbortSignal[] = []

/** The rows as the board hands them over, drawn by a module that knows nothing else of the board. */
const rows: Draw = (screen, stay) => {
  stays.push(stay.signal)
  mount(screen, stay, () => () => list(seatOf(screen).rows.value))
}

const says = { zh: "测试用的布局", en: "A layout for a test" }
const beside = contract({ id: "beside", name: says, what: says, gives: [give(boardLayouts, { id: "beside.layout", feature: "beside.layout", data: mapLayout.data })] })
const rare = contract({ id: "rare", name: says, what: says, gives: [give(boardLayouts, { id: "rare.layout", feature: "rare.layout", data: planeLayout.data })] })
const once = (what: string) => { let failed = false; return () => { if (!failed) { failed = true; throw new Error(what) } } }
const starts = once("this module did not start"), draws = once("this module did not draw")

/** Two modules that give the board a layout: one beside its own; the other among the rare ones, where first the module doesn't start and then its drawing fails. */
export const guests: readonly Module[] = [
  { of: beside, load: async () => ({ default: implement(beside, () => ({ gives: { "beside.layout": rows } })) }) },
  { of: rare, load: async () => { starts(); return { default: implement(rare, () => ({ gives: { "rare.layout": (screen, stay) => { draws(); return rows(screen, stay) } } })) } } },
]
