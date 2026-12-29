import type { LayoutSeat } from "../../contracts/board.ts";
import type { DeletedPlace, Task } from "../../contracts/task.ts";
import type { Screen } from "../../kernel/index.ts";
import type { TaskIndex } from "../../shared/tasks.ts";
import type { Entries, Live } from "../../ui/index.ts";

export type Read = TaskIndex<Task, DeletedPlace>;
/** The place on the board into which the map and the free plane draw. The rows are the board's: only its own functions look into them. */
export type Seat = LayoutSeat<Live<Entries<unknown>>, Live<Read>>;
export const seatOf = (screen: Screen) => screen.input as Seat;
