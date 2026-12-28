import { createSecrets } from "../../../src/platform/services/index.ts";
import type { Secrets } from "../../../src/contracts/services.ts";

export interface FakeSecrets {
  readonly service: Secrets;
  readonly raw: Map<string, string>;
  failNext(error?: Error): void;
}

export function createFakeSecrets(options: { readonly withDelete?: boolean } = {}): FakeSecrets {
  const raw = new Map<string, string>();
  let nextError: Error | undefined;
  const checkFault = () => {
    if (!nextError) return;
    const err = nextError;
    nextError = undefined;
    throw err;
  };
  const service = createSecrets(
    {
      getSecret(id) {
        checkFault();
        return raw.has(id) ? raw.get(id)! : null;
      },
      setSecret(id, secret) {
        checkFault();
        raw.set(id, secret);
      },
    },
    options.withDelete === false ? undefined : {
      deleteSecret(id) {
        checkFault();
        raw.delete(id);
      },
    },
  );
  return {
    service,
    raw,
    failNext(error = new Error("secret backend error")) {
      nextError = error;
    },
  };
}
