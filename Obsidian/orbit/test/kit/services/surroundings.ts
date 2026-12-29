import { createSurroundingsController, type SurroundingsController } from "../../../src/platform/services/index.ts";
import { surroundingsChanged, type Surroundings } from "../../../src/contracts/services.ts";

export interface FakeSurroundings extends SurroundingsController {
  update(patch: Partial<Surroundings>): boolean;
}

export function createFakeSurroundings(options: {
  readonly initial?: Partial<Surroundings>;
  readonly emit: (signal: typeof surroundingsChanged, snapshot: Surroundings) => void;
  readonly signal: AbortSignal;
}): FakeSurroundings {
  let state: Surroundings = {
    app: "1.16", system: "other",
    form: "computer",
    language: "zh",
    dark: false,
    fontSize: 16,
    timeZone: "UTC",
    reducedMotion: false,
    online: true,
    carrier: null,
    ...options.initial,
  };
  const controller = createSurroundingsController({
    read: () => state,
    emit: snap => options.emit(surroundingsChanged, snap),
    signal: options.signal,
  });
  return {
    ...controller,
    update(patch) {
      state = { ...state, ...patch };
      return controller.refresh();
    },
  };
}
