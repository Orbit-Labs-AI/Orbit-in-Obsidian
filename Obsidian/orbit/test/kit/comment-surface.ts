export const COMMENT_VIEW = '.workspace-leaf-content[data-type="orbit-comment.side"]';
export const SURFACE = `:is(${COMMENT_VIEW}, .orbit-margin-card[data-open], .orbit-dialog)`;
export const COMMENT_BOX = SURFACE + " .orbit-composer .cm-content";

export const composerFocused = (surface: string): boolean => {
  const active = document.activeElement as HTMLElement | null;
  return !!active?.classList.contains("cm-content") && active.getClientRects().length > 0 && !!active.closest(".orbit-composer")?.closest(surface);
};
