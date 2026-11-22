export const PERSONAL_BANNED_WORDING = /\b(?:teams?|teammates?|collaborat\w*|members?|membership|assignees?|assign(?:s|ed|ing|ment)?|owners?|owned|authors?|mentions?|mentioned|permissions?|decisions?|decided?|votes?|voted|voting|comments?|commented|maintainers?|admins?)\b|团队|协作|成员|负责人|所有者|作者|提及|权限|决策|投票|评论|讨论|分配|与我相关|维护者|管理员/i;

export function bannedWordingIn(catalog) {
  return Object.entries(catalog).filter(([key, text]) => PERSONAL_BANNED_WORDING.test(key) || PERSONAL_BANNED_WORDING.test(text)).map(([key]) => key);
}
