import type * as DocxModule from "docx";
import type { BuildContext } from "./context.ts";

export function ensureOrderedStartRef(ctx: BuildContext, level: number, start: number): string {
  if (start === 1) return "orbit-ordered";
  const key = "orbit-ordered-l" + level + "-s" + start;
  if (!ctx.orderedStartConfigs.has(key)) {
    ctx.orderedStartConfigs.set(key, { level, start });
  }
  return key;
}

export function createNumberingConfig(ctx: BuildContext, eastFont: string): DocxModule.INumberingOptions {
  const { docx, theme } = ctx;
  const bullets = ["•", "◦", "▪", "‣", "•", "◦", "▪", "‣", "•"];
  const orderedFormats = [
    docx.LevelFormat.DECIMAL,
    docx.LevelFormat.LOWER_LETTER,
    docx.LevelFormat.LOWER_ROMAN,
    docx.LevelFormat.DECIMAL,
    docx.LevelFormat.LOWER_LETTER,
    docx.LevelFormat.LOWER_ROMAN,
    docx.LevelFormat.DECIMAL,
    docx.LevelFormat.LOWER_LETTER,
    docx.LevelFormat.LOWER_ROMAN,
  ];
  const latinFont = theme.fonts.latin.primary;

  const makeOrderedLevels = (overrideLevel?: number, overrideStart?: number) =>
    orderedFormats.map((format, level) => ({
      level,
      format,
      text: "%" + (level + 1) + ".",
      alignment: docx.AlignmentType.LEFT,
      start: overrideLevel === level && overrideStart !== undefined ? overrideStart : 1,
      suffix: docx.LevelSuffix.SPACE,
      style: {
        paragraph: {
          indent: { left: 400 + level * 320, hanging: 260 },
        },
        run: {
          font: { ascii: latinFont, hAnsi: latinFont, eastAsia: eastFont },
        },
      },
    }));

  const config: DocxModule.INumberingOptions["config"][number][] = [
    {
      reference: "orbit-bullet",
      levels: bullets.map((sym, level) => ({
        level,
        format: docx.LevelFormat.BULLET,
        text: sym,
        alignment: docx.AlignmentType.LEFT,
        suffix: docx.LevelSuffix.SPACE,
        style: {
          paragraph: {
            indent: { left: 360 + level * 320, hanging: 220 },
          },
          run: {
            font: { ascii: latinFont, hAnsi: latinFont, eastAsia: eastFont },
          },
        },
      })),
    },
    {
      reference: "orbit-ordered",
      levels: makeOrderedLevels(),
    },
  ];

  for (const [reference, spec] of ctx.orderedStartConfigs) {
    config.push({
      reference,
      levels: makeOrderedLevels(spec.level, spec.start),
    });
  }

  return { config };
}
