import { createClock } from "./clock.mjs";
import { createMemoryDisk } from "./disk.mjs";
import { inActivity } from "./gate.mjs";
import loader from "./loader.cjs";
import { printsAs } from "./print.mjs";
import { createRandom } from "./random.mjs";

export function createProgram({ files = {}, clock = createClock(), random = createRandom(1), disk = createMemoryDisk(files, { clock }), offsetMs = 0, obsidian = {}, overrides = {}, builtins = {}, globals = {} } = {}) {
  let time = null;
  let sandbox = null;
  const start = () => {
    time = clock.device({ offsetMs, random: random.next });
    sandbox = loader.createSandbox(typeof obsidian === "function" ? obsidian({ clock, disk }) : obsidian, {
      overrides,
      builtins: { ...disk.builtins(), ...builtins },
      globals: { ...time.globals(), ...disk.globals(), ...globals },
    });
  };
  const program = {
    clock,
    disk,
    random,
    get time() { return time; },
    get fs() { return disk.fs; },
    get globalThis() { return sandbox.globalThis; },
    source: relativePath => sandbox.source(relativePath),
    require: file => sandbox.require(file),
    activity: (name, work) => inActivity(name, work),
    end() {
      disk.end();
      time.stop();
    },
    restart() {
      program.end();
      disk.restart();
      start();
      return program;
    },
  };
  start();
  return printsAs(program, () => `program over ${disk.base}`);
}
