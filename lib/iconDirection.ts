/**
 * Material glyphs that point along the reading direction. React Native's RTL
 * layout (I18nManager.forceRTL) flips rows but not glyphs, so in Arabic a back
 * arrow would still point left and a disclosure chevron right. These names are
 * mirrored horizontally in RTL; non-directional glyphs never are.
 */
const DIRECTIONAL = new Set([
  "arrow_back", "arrow_forward", "chevron_left", "chevron_right",
  "arrow-back", "arrow-forward", "chevron-left", "chevron-right",
]);

export function iconMirrorStyle(name: string, isRtl: boolean): { transform: [{ scaleX: -1 }] } | undefined {
  return isRtl && DIRECTIONAL.has(name) ? { transform: [{ scaleX: -1 }] } : undefined;
}
