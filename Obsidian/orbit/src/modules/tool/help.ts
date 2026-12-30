import { getHelp, outsideRefusals, skillTexts, type SkillTexts } from "../../contracts/tool.ts";
import type { Context, Eye, Language, Of } from "../../kernel/index.ts";
import { guideAccess, type GuideWhenEnv } from "../../shared/guide/index.ts";
import { loadGuideBody, loadGuideMeta } from "../../ui/guide-pack.ts";
import { Catalogue, formatOperationDetail, formatOperationShort, paginate, permissionTag } from "./catalogue.ts";
import { availableSkills, serveSkill } from "./skills.ts";

function headerFor(context: Context, eye: Eye, language: Language): string {
  const solo = context.workspace.kind === "solo";
  const agent = eye.by.agent?.id ?? null;
  const asker = (eye as { readonly requested?: string }).requested ?? eye.by.person;
  if (language === "zh") {
    const actor = agent ? `当前以 ${agent} 身份为本人工作` : "当前由本人调用";
    const scope = solo ? "个人工作区" : `团队工作区，发起者：${asker}`;
    return `${actor}（${scope}）。调用权限仅供参考，实际调用时会按具体对象再次判断。`;
  }
  const actor = agent ? `Acting as ${agent} for the owner` : "Called by the owner";
  const scope = solo ? "solo workspace" : `team workspace, asked by ${asker}`;
  return `${actor} (${scope}). Permissions shown are informational and checked again on the actual call.`;
}

export function createHelpHandler(context: Context, catalogue: Catalogue) {
  const getSkillTexts = (): SkillTexts => (context.has(skillTexts) ? context.use(skillTexts) : {});

  return async (input: Of<typeof getHelp.input>, eye: Eye): Promise<Of<typeof getHelp.output>> => {
    const language: Language = input.language ?? (context.say({ zh: "zh", en: "en" }) === "zh" ? "zh" : "en");
    const part = input.part ?? 1;
    const about = input.about?.trim() ?? "";
    const workspace = context.workspace.kind;
    const skillOptions = {
      isOn: (id: string) => catalogue.isModuleOn(id),
      noteOf: (id: string, lang: Language) => catalogue.moduleNote(id, lang),
      workspace,
      language,
    };
    const texts = getSkillTexts();

    if (!about) {
      const lines: string[] = [headerFor(context, eye, language), ""];
      lines.push(language === "zh" ? "已开启的模块：" : "Active modules:");
      for (const mod of catalogue.activeModules()) {
        const label = mod.name?.[language] ?? mod.id;
        const what = mod.what?.[language] ? ` — ${mod.what[language]}` : "";
        lines.push(`- ${mod.id}（${label}）${what}`);
      }
      const skills = availableSkills(texts, skillOptions);
      if (skills.length) {
        lines.push("", language === "zh" ? "可用技能：" : "Skills:");
        for (const s of skills) lines.push(`- ${s.id}: ${s.description || s.name}`);
      }
      lines.push("", language === "zh"
        ? "可用 about 传入技能名、模块名、操作名、guide/<page>（或 guide/ 列出指南页），或要查找的词。"
        : "Pass a skill name, module name, operation name, guide/<page> (or guide/ to list guide pages), or keywords in about.");
      return paginate(lines.join("\n"), part);
    }

    const lowerAbout = about.toLowerCase();
    if (lowerAbout === "guide" || lowerAbout.startsWith("guide/")) {
      const rest = lowerAbout === "guide" ? "" : about.slice(6).trim();
      const env: GuideWhenEnv = {
        workspace,
        role: workspace === "team" && eye.by.person === context.me && context.role() === "maintainer" ? "maintainer" : undefined,
      };
      const access = guideAccess(await loadGuideMeta(), env);
      if (!rest) {
        const pages = access.visiblePages();
        const lines: string[] = [
          language === "zh"
            ? "当前可读的指南页面（用 about 传 guide/<page> 阅读，可加 #小节 定位）："
            : "Guide pages you can read (pass guide/<page> in about to read one, optionally with #section):",
        ];
        if (!pages.length) lines.push(language === "zh" ? "当前没有可读的指南页面。" : "No guide pages are available right now.");
        for (const group of access.visibleGroups()) {
          const inGroup = pages.filter(page => page.group === group.id);
          if (!inGroup.length) continue;
          lines.push("", `${group[language]}:`);
          for (const page of inGroup) lines.push(`- guide/${page.id} — ${page[language]}: ${page.question[language]}`);
        }
        return paginate(lines.join("\n"), part);
      }
      const hash = rest.indexOf("#");
      const rawPage = (hash >= 0 ? rest.slice(0, hash) : rest).trim();
      const rawSection = hash >= 0 ? rest.slice(hash + 1).trim() : "";
      const body = await loadGuideBody();
      const readable = rawPage && !rawPage.includes("/") ? access.readPage(body, rawPage, language, rawSection || undefined) : null;
      if (readable) {
        const lines = [`guide/${readable.page.id} — ${readable.page[language]}`];
        if (readable.section) lines.push(readable.section[language]);
        if (readable.redirectedFrom) {
          lines.push(language === "zh"
            ? `（已从当前不可见的 guide/${readable.redirectedFrom} 转到本页）`
            : `(Redirected here from guide/${readable.redirectedFrom}, which is not visible to you)`);
        }
        lines.push("", readable.markdown);
        return paginate(lines.join("\n"), part);
      }
      const miss = language === "zh"
        ? `没有找到指南页面“guide/${rest}”。用 about 传 guide/ 查看当前可读的指南页面。`
        : `No guide page for "guide/${rest}". Pass guide/ in about to list the guide pages you can read.`;
      return paginate(miss, part);
    }

    const skillKey = Object.keys(texts).find(k => k.toLowerCase() === about.toLowerCase());
    if (skillKey) {
      const pair = texts[skillKey]!;
      const served = serveSkill(skillKey, pair[language] ?? pair.en, skillOptions);
      if (!served) {
        const missing = language === "zh"
          ? `技能“${skillKey}”所需的模块当前未开启。`
          : `Skill "${skillKey}" is unavailable because its required modules are off.`;
        return paginate(missing, part);
      }
      const lines: string[] = [served.text];
      const opLines: string[] = [];
      for (const opId of served.operations) {
        const found = catalogue.findOperationByName(opId);
        if (found && !found.hidden) {
          const perm = catalogue.permissionOf(found.entry.operation, eye, language);
          opLines.push(formatOperationShort(found.entry.operation, perm, language));
        }
      }
      if (opLines.length) {
        lines.push("", language === "zh" ? "涉及的操作：" : "Operations referenced:", ...opLines);
      }
      return paginate(lines.join("\n"), part);
    }

    const exact = catalogue.findOperationByName(about);
    if (exact) {
      if (exact.hidden === "person-only") {
        const msg = language === "zh"
          ? `${exact.operation.id}（${exact.operation.name.zh}）只能由本人直接操作，Agent 不能调用。`
          : `${exact.operation.id} (${exact.operation.name.en}) can only be done by the person directly; agents cannot call it.`;
        return paginate(msg, part);
      }
      if (exact.hidden === "not-readable") {
        const opens = (exact.operation as { readonly opens?: string }).opens;
        const msg = opens !== undefined
          ? (language === "zh"
            ? `${exact.operation.id}（${exact.operation.name.zh}）会打开页面、笔记或设置，Agent 不能通过 read 调用它。`
            : `${exact.operation.id} (${exact.operation.name.en}) opens a page, note or setting, so an agent cannot call it through read.`)
          : (language === "zh"
            ? `${exact.operation.id}（${exact.operation.name.zh}）不能由 Agent 通过 read 调用：${outsideRefusals["read-side-effect"].zh}。`
            : `${exact.operation.id} (${exact.operation.name.en}) cannot be called by an agent through read: ${outsideRefusals["read-side-effect"].en}.`);
        return paginate(msg, part);
      }
      const perm = catalogue.permissionOf(exact.entry.operation, eye, language);
      return paginate(formatOperationDetail(exact.entry.operation, perm, language), part);
    }

    const mod = catalogue.findModule(about);
    if (mod) {
      const lines: string[] = [`${mod.id} — ${mod.name?.[language] ?? mod.id}`];
      if (mod.what?.[language]) lines.push(mod.what[language]);
      const skillNote = typeof mod.skill === "string" ? mod.skill : mod.skill?.[language];
      if (skillNote) lines.push("", skillNote);
      const ops = catalogue.callableEntries().filter(e => e.module.id === mod.id);
      if (ops.length) {
        lines.push("", language === "zh" ? "可用操作：" : "Operations:");
        for (const entry of ops) {
          const perm = catalogue.permissionOf(entry.operation, eye, language);
          lines.push(`- ${entry.operation.id} [${permissionTag(perm, language)}] — ${entry.operation.name[language]}：${entry.operation.what[language]}`);
        }
      } else {
        lines.push("", language === "zh" ? "此模块当前没有可供 Agent 调用的操作。" : "No operations in this module are callable by agents.");
      }
      return paginate(lines.join("\n"), part);
    }

    const matches = catalogue.search(about, 5);
    if (!matches.length) {
      const none = language === "zh"
        ? `没有找到与“${about}”匹配的技能、模块或操作。不带参数调用 tool.get-help 可查看全部模块。`
        : `No matching skill, module, or operation for "${about}". Call tool.get-help with no arguments to list active modules.`;
      return paginate(none, part);
    }
    const lines: string[] = [
      language === "zh" ? `与“${about}”最相近的操作：` : `Closest operations for "${about}":`,
    ];
    for (const entry of matches) {
      const perm = catalogue.permissionOf(entry.operation, eye, language);
      lines.push(formatOperationShort(entry.operation, perm, language));
      lines.push(`  ${entry.operation.what[language]}`);
    }
    return paginate(lines.join("\n"), part);
  };
}
