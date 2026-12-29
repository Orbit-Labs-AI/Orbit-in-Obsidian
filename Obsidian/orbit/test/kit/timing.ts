/** A limit of real time is over. On a busy machine that alone proves nothing: the runner asks the file once more, alone, before it calls the case red. */
export class TooLate extends Error {
  readonly code = "ERR_TOO_LATE";
}

/** Only for what is itself about real time, such as a server that answers beside a flood. What our own code costs is counted in steps. */
export function inTime(ms: number, most: number, what: string) {
  if (ms >= most) throw new TooLate(`${what} took ${Math.round(ms)} ms, at most ${most}`);
}
