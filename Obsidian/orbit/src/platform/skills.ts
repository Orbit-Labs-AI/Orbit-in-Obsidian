import { gunzipSync } from "fflate";
import type { SkillTexts } from "../contracts/tool.ts";
import { compressedBytes } from "../shared/compressed-bytes.ts";
import { bundledGuide } from "../shared/guide/book.ts";

export function bundledSkills(guide = bundledGuide) {
  let texts: SkillTexts | undefined;
  return {
    for(): SkillTexts {
      if (!guide) throw new Error("Missing ORBIT_GUIDE");
      return texts ??= JSON.parse(new TextDecoder().decode(gunzipSync(compressedBytes(guide.skills, atob))));
    },
  };
}
