/**
 * Lightweight markdown → readable plain text.
 *
 * Agent reasoning/output is markdown, but the run-detail card has no
 * markdown renderer (and we don't want to pull a native/JS dependency
 * just for a monitoring read-out). Rather than show raw `##`, `**`,
 * fenced ``` ``` and link syntax to the user, de-noise the common tokens
 * into clean prose. This is NOT a full parser — just a display cleanup.
 */
export function mdToText(src: string | null | undefined): string {
  if (!src) return "";
  let s = src.replace(/\r\n/g, "\n");
  // Fenced code blocks → keep the inner code lines, drop the ``` fences + language.
  s = s.replace(/```[^\n]*\n?/g, "");
  // Headings: drop the leading # markers (keep the heading text).
  s = s.replace(/^[ \t]*#{1,6}[ \t]+/gm, "");
  // Emphasis: bold / italic / strikethrough markers.
  s = s.replace(/(\*\*\*|\*\*|\*|___|__|_|~~)(.*?)\1/g, "$2");
  // Inline code backticks.
  s = s.replace(/`([^`]+)`/g, "$1");
  // Blockquote markers.
  s = s.replace(/^[ \t]*>[ \t]?/gm, "");
  // Bullet list markers → •.
  s = s.replace(/^[ \t]*[-*+][ \t]+/gm, "• ");
  // Links [text](url) → text.
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  // Collapse 3+ blank lines.
  s = s.replace(/\n{3,}/g, "\n\n");
  return s.trim();
}
