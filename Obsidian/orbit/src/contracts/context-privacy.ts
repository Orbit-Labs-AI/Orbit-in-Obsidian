import { point, type Key } from "../kernel/index.ts";

export type Visibility = "shared" | "private" | "unknown";

export interface PrivacyClassifier {
  classify(target: Key, path?: string): Visibility | Promise<Visibility>;
}

export const privacy = point<Record<never, never>, PrivacyClassifier>({
  id: "context.privacy",
  feature: "context.privacy",
  name: { zh: "上下文私密来源判断", en: "Context privacy classifier" },
});
