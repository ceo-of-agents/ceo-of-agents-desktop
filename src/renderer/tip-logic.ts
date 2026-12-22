// The contextual tip in the side panel: what a click puts in the chief of staff's box.

/**
 * What a click puts in the composer: the phrase, with the "..." part (the user completes it) selected, else the cursor at the end.
 * A box that already has text is never overwritten: the phrase goes on a new line after it (no extra newline when the text already
 * ends with one) and the selection moves with it.
 */
export function phraseInsertion(phrase: string, draft = ''): { text: string; selStart: number; selEnd: number } {
  const head = draft.trim() === '' ? '' : draft.endsWith('\n') ? draft : `${draft}\n`;
  const at = phrase.indexOf('...');
  const [selStart, selEnd] = at >= 0 ? [at, at + 3] : [phrase.length, phrase.length];
  return { text: head + phrase, selStart: head.length + selStart, selEnd: head.length + selEnd };
}

/** The tip after `id` in the list, wrapping to the start; the first tip when `id` is not in it; null for an empty list. */
export function nextTip<T extends { id: string }>(tips: readonly T[], id: string | null): T | null {
  if (tips.length === 0) return null;
  const i = tips.findIndex((x) => x.id === id);
  return tips[(i + 1) % tips.length];
}

/** "Got it": the list without `id`, and the tip that followed it (the first one if it was last; null when none is left). */
export function afterGotIt<T extends { id: string }>(tips: readonly T[], id: string): { tips: T[]; current: T | null } {
  const i = tips.findIndex((x) => x.id === id);
  const rest = tips.filter((x) => x.id !== id);
  if (rest.length === 0) return { tips: rest, current: null };
  return { tips: rest, current: rest[i < 0 ? 0 : i % rest.length] };
}

/** What one org's tip box holds, kept in memory while the app runs. */
export interface OrgTips<T> {
  /** The tips that applied at the last successful read. */
  tips: T[];
  /** The tip of the box; null: no box. */
  shown: T | null;
  off: boolean;
  /** Dismissed with "Got it": a list read before the dismissal was saved must not bring them back. */
  gone: string[];
}

export const NO_ORG_TIPS: OrgTips<never> = { tips: [], shown: null, off: false, gone: [] };

/**
 * After a successful read. The tip in the box stays whatever its condition says now; only a dismissal or turning tips off
 * removes it at once. A tip is chosen when the org is `opening` (or in place of a dismissed one), which is also when a tip
 * whose suggestion is done entirely is dropped.
 */
export function receiveTips<T extends { id: string }>(
  s: OrgTips<T>,
  read: { off: boolean; tips: readonly T[]; standing: readonly T[]; done: readonly string[]; dismissed: readonly string[] },
  opening: boolean,
): OrgTips<T> {
  if (read.off) return { ...s, off: true };
  const tips = read.tips.filter((x) => !s.gone.includes(x.id));
  let shown = s.shown;
  const dismissed = !!shown && read.dismissed.includes(shown.id);
  if (shown && (dismissed || (opening && read.done.includes(shown.id)))) shown = null;
  else if (shown) shown = read.standing.find((x) => x.id === shown!.id) ?? shown;
  if (!shown && (opening || dismissed)) shown = tips[0] ?? null;
  return { ...s, off: false, tips, shown };
}

/** "Next tip": the one after the tip in the box, among those that apply now. */
export function chooseNext<T extends { id: string }>(s: OrgTips<T>): OrgTips<T> {
  return { ...s, shown: nextTip(s.tips, s.shown?.id ?? null) ?? s.shown };
}

/** "Got it": `id` is gone for good and the tip that followed it takes the box. */
export function dismiss<T extends { id: string }>(s: OrgTips<T>, id: string): OrgTips<T> {
  const r = afterGotIt(s.tips, id);
  return { ...s, tips: r.tips, shown: r.current, gone: [...s.gone, id] };
}

/** How many tips the box goes through: those that apply now, plus the one on screen when it no longer does. */
export function tipCount<T extends { id: string }>(s: OrgTips<T>): number {
  const id = s.shown?.id;
  return id === undefined ? 0 : s.tips.length + (s.tips.some((x) => x.id === id) ? 0 : 1);
}
