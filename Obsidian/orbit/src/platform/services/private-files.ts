import { Refusal, type Orbit, type Provider } from "../../kernel/index.ts";
import { privateFiles, type PrivateFiles } from "../../contracts/services.ts";

const defaults = new WeakSet<object>();

export function isDefaultPrivateFiles(provider: unknown): boolean {
  return typeof provider === "object" && provider !== null && defaults.has(provider);
}

const denied = () => new Refusal("private", {
  en: "This run cannot use private files because its answer may be shared.",
  zh: "此次运行的回复可能被共享，因此不能读写私密文件。",
});

export function createPrivateFiles(getStore: () => Orbit["store"] | undefined): Provider<PrivateFiles> {
  const provider: Provider<PrivateFiles> = {
    for({ by, readPrivate }) {
      const needStore = () => {
        const store = getStore();
        if (!store) throw new Refusal("off", privateFiles.missing);
        return store;
      };
      return {
        get reach() {
          return getStore()?.privateFiles.reach ?? "this-device";
        },
        async put(bytes) {
          const store = needStore();
          if (readPrivate ? !readPrivate() : by.person !== store.person || !!by.agent) throw denied();
          return store.putPrivateFile(bytes);
        },
        async get(name) {
          const store = needStore();
          if (readPrivate ? !readPrivate() : by.person !== store.person || !!by.agent) {
            if (by.person !== store.person) return undefined;
            throw denied();
          }
          return store.getPrivateFile(name);
        },
      };
    },
  };
  defaults.add(provider);
  return provider;
}
