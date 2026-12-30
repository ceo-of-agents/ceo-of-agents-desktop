// Pure helpers of the side panel (restyle pass 3): whole-panel collapse, the keyboard shortcut, option labels,
// the order of waiting items, the "Recent chats" list of a department. No React, no window: tested in test/renderer/panel-logic.test.ts.
import type { OrgId, PluginActionState, PrereqStatus, SignInState, WaitingItem } from '../shared/types';
import { formatDayMonth, monthName } from '../shared/format';
import { t, tn } from '../shared/strings';
import { stripMarkdown } from './markdown-safety';
import { ageText, prereqChecks, waitingButtons, type KeyValueStorage, type PrereqId } from './logic';
import { isMac } from './platform';

// ---------- whole-panel collapse ----------

export const panelHiddenKey = (orgId: OrgId): string => `coa.panelHidden.${orgId}`;

/** True when the user hid the whole side panel of this org. Missing or bad data means shown. */
export function loadPanelHidden(storage: KeyValueStorage, orgId: OrgId): boolean {
  try {
    return storage.getItem(panelHiddenKey(orgId)) === '1';
  } catch {
    return false;
  }
}

export function savePanelHidden(storage: KeyValueStorage, orgId: OrgId, hidden: boolean): void {
  try {
    storage.setItem(panelHiddenKey(orgId), hidden ? '1' : '0');
  } catch {
    // storage full or blocked: the state just is not remembered
  }
}

/** The subset of a keyboard event the shortcut check reads. */
export interface KeyLike {
  code: string;
  key: string;
  metaKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
}

/**
 * Cmd+Option+S on macOS, Ctrl+Shift+B elsewhere (Ctrl+Shift+S is the menu's Scheduled item, and Ctrl+Alt is what AltGr
 * sends while typing). On a Mac the physical key (`code`) is matched, because Option+S types another character (`key` is
 * "ß"); elsewhere the letter (`key`) is matched, so it is right on non-QWERTY layouts.
 */
export function isPanelShortcut(e: KeyLike, mac: boolean = isMac()): boolean {
  if (mac) return e.code === 'KeyS' && e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey;
  return e.key.toLowerCase() === 'b' && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;
}

/** The shortcut as the panel button's tooltip writes it. */
export function panelShortcutText(mac: boolean = isMac()): string {
  return t(mac ? 'panel.shortcutMac' : 'panel.shortcutOther');
}

// ---------- waiting items ----------

export const OPTION_LABEL_MAX = 32;

/** An option label cut to `max` characters with an ellipsis (whole text when it fits). Counts characters, not UTF-16 units. */
export function cutLabel(label: string, max: number = OPTION_LABEL_MAX): string {
  const flat = label.replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length <= max ? flat : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/** True when any option label of the item is longer than the button limit (counted on the text without Markdown markers). */
export function hasLongOption(item: WaitingItem, max: number = OPTION_LABEL_MAX): boolean {
  return (item.options ?? []).some((o) => Array.from(stripMarkdown(o.label).replace(/\s+/g, ' ').trim()).length > max);
}

/**
 * The order of top-level items (plugin schema pending-order/1). Items with a `rank` (named in company/pending-order.md) come
 * first, by rank. The others follow in the default order, each rule breaking the ties of the one before: overdue first (the
 * earliest end of the due period at the top, whatever the urgency); `high` before the rest; the closest due date, by the last
 * day of its period (no valid due: after the dated ones); the oldest `since` (none: last); the input order. Does not change
 * the input.
 */
export function sortWaiting(items: WaitingItem[], now: Date = new Date()): WaitingItem[] {
  const keyOf = (w: WaitingItem) => {
    const due = dueEnd(w.due)?.getTime() ?? Infinity;
    return [
      w.rank ?? Infinity,
      overdueDays(w.due, now) > 0 ? due : Infinity,
      w.urgency === 'high' ? 0 : 1,
      due,
      /^\d{4}-\d{2}-\d{2}/.exec(w.since ?? '')?.[0] ?? '9999-99-99',
    ];
  };
  return items
    .map((w) => ({ w, key: keyOf(w) }))
    .sort((a, b) => {
      const i = a.key.findIndex((v, n) => v !== b.key[n]);
      return i < 0 ? 0 : a.key[i] < b.key[i] ? -1 : 1;
    })
    .map((x) => x.w);
}

/** A top-level item with the items listed under it (plugin schemas state/1 and todo/1, "Parent and child items"); `children` is empty for a plain item. */
export interface WaitingGroup {
  item: WaitingItem;
  children: WaitingItem[];
}

/**
 * The panel's groups: the top-level items in `sortWaiting` order (so a group sits where its parent's place, urgency and dates put it),
 * each with its children in the order of the hq file. An item whose `parent` is not in the list is shown as a top-level item.
 */
export function groupWaiting(items: WaitingItem[], now: Date = new Date()): WaitingGroup[] {
  const codes = new Set(items.map((i) => i.code));
  const kids = new Map<string, WaitingItem[]>();
  const tops: WaitingItem[] = [];
  for (const i of items) {
    if (i.parent && i.parent !== i.code && codes.has(i.parent)) kids.set(i.parent, [...(kids.get(i.parent) ?? []), i]);
    else tops.push(i);
  }
  return sortWaiting(tops, now).map((item) => ({ item, children: kids.get(item.code) ?? [] }));
}

/** The items under `code`, in the panel's order. */
export const childrenOf = (items: WaitingItem[], code: string): WaitingItem[] => groupWaiting(items).find((g) => g.item.code === code)?.children ?? [];

/** The groups one after the other: each parent, then its children. */
export const flattenGroups = (groups: readonly WaitingGroup[]): WaitingItem[] => groups.flatMap((g) => [g.item, ...g.children]);

/** "6 November" (with the year when it is not the current one) from a YYYY-MM-DD date, read as a local day. Empty when unknown. */
export function sinceLabel(since: string | null, now: Date = new Date(), locale?: string): string {
  const m = since ? /^(\d{4})-(\d{2})-(\d{2})/.exec(since) : null;
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return formatDayMonth(d, 'long', d.getFullYear() !== now.getFullYear(), locale);
}

/** "17 Nov" (with the year when it is not the current one) from a YYYY-MM-DD date, read as a local day. Empty when unknown. */
export function dayLabel(day: string | null, now: Date = new Date(), locale?: string): string {
  const m = day ? /^(\d{4})-(\d{2})-(\d{2})/.exec(day) : null;
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return formatDayMonth(d, 'short', d.getFullYear() !== now.getFullYear(), locale);
}

const DUE_PARTS_RE = /^(\d{4})(?:-(?:(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?|Q([1-4])))?$/;

/** The last day (local) of the period a due value names: a day, a month `YYYY-MM`, a quarter `YYYY-Qn` or a year `YYYY`. Null when it is not valid. */
export function dueEnd(due: string | null | undefined): Date | null {
  const m = due ? DUE_PARTS_RE.exec(due) : null;
  if (!m) return null;
  const y = Number(m[1]);
  let end: Date;
  if (m[3]) {
    end = new Date(y, Number(m[2]) - 1, Number(m[3]));
    if (end.getMonth() !== Number(m[2]) - 1) return null; // 30 February and the like
  } else if (m[2]) end = new Date(y, Number(m[2]), 0);
  else if (m[4]) end = new Date(y, Number(m[4]) * 3, 0);
  else end = new Date(y, 11, 31);
  return end;
}

/** Whole local days after the end of the due period; 0 when it is not overdue yet (or the value is invalid). */
export function overdueDays(due: string | null | undefined, now: Date = new Date()): number {
  const end = dueEnd(due);
  if (!end) return 0;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((today.getTime() - end.getTime()) / 86400000));
}

/** "Due 20 Jan" (a day; the year when it is not the current one), "Due Jan 2027", "Due Q1 2027" or "Due 2027". Empty when the value is invalid. */
export function dueLabel(due: string | null | undefined, now: Date = new Date(), locale?: string): string {
  const m = due ? DUE_PARTS_RE.exec(due) : null;
  const end = dueEnd(due);
  if (!m || !end) return '';
  if (m[3]) return t('waiting.due.label', { date: formatDayMonth(end, 'short', end.getFullYear() !== now.getFullYear(), locale) });
  if (m[2]) return t('waiting.due.label', { date: t('format.monthYear', { month: monthName(end.getMonth(), 'short', locale), year: m[1] }) });
  if (m[4]) return t('waiting.due.quarter', { quarter: m[4], year: m[1] });
  return t('waiting.due.label', { date: m[1] });
}

/** What a card shows for a due item: the overdue label once the period has passed, else the due label; `overdue` tells which. Null without a valid due. */
export function dueDisplay(due: string | null | undefined, now: Date = new Date(), locale?: string): { text: string; label: string; overdue: boolean } | null {
  const label = dueLabel(due, now, locale);
  if (!label) return null;
  const n = overdueDays(due, now);
  return { text: n > 0 ? tn('waiting.overdue', n) : label, label, overdue: n > 0 };
}

// ---------- waiting item actions (5.9) ----------

export type ActionVariant = 'secondary' | 'you' | 'you-outline' | 'quiet';
export type ActionId = 'approve' | 'decline' | 'done' | 'answer' | 'reply' | 'option';

export interface ActionSpec {
  id: ActionId;
  variant: ActionVariant;
  /** Set for an option: its letter and its label (Markdown source). */
  optionKey?: string;
  optionLabel?: string;
}

/** String key of the kind chip of a waiting item: a todo item (T) has its own label, the others follow their kind tag; null when untagged. */
export const waitingKindKey = (item: WaitingItem): string | null => (item.action === 'wait' ? 'waiting.kind.wait' : item.kind === 'T' ? 'waiting.kind.todo' : item.action ? `waiting.kind.${item.action}` : null);

export const MAX_OPTION_BUTTONS = 3;

/**
 * The buttons of a waiting item, by kind (the table of 5.9): one primary action per kind and Reply on every item.
 * An item without a kind tag gets Reply only, as a secondary button: the app cannot know the right action.
 * `more` holds the options after the third: they unfold under "More options".
 */
export function waitingActionSpecs(item: WaitingItem): { visible: ActionSpec[]; more: ActionSpec[] } {
  const untagged = item.action === null;
  const specs: ActionSpec[] = waitingButtons(item).map((b): ActionSpec => {
    if (b === 'approve' || b === 'done' || b === 'answer') return { id: b, variant: 'you' };
    if (b === 'decline') return { id: 'decline', variant: 'secondary' };
    if (b === 'reply') return { id: 'reply', variant: untagged ? 'secondary' : 'quiet' };
    const key = b.slice('option:'.length);
    return { id: 'option', variant: 'you-outline', optionKey: key, optionLabel: item.options?.find((o) => o.key === key)?.label ?? key };
  });
  const options = specs.filter((s) => s.id === 'option');
  if (options.length <= MAX_OPTION_BUTTONS) return { visible: specs, more: [] };
  const more = options.slice(MAX_OPTION_BUTTONS);
  return { visible: specs.filter((s) => !more.includes(s)), more };
}

/** Rows of a list whose removed items stay for a while, marked `leaving`, so they can animate out. */
export interface LeavingRow<T> {
  key: string;
  item: T;
  leaving: boolean;
}

/** The current items in order, plus the rows that were in `prev` and are gone, kept (leaving) at their old position. */
export function mergeLeaving<T>(prev: LeavingRow<T>[], items: T[], keyOf: (x: T) => string): LeavingRow<T>[] {
  const rows: LeavingRow<T>[] = items.map((item) => ({ key: keyOf(item), item, leaving: false }));
  const live = new Set(rows.map((r) => r.key));
  prev.forEach((r, i) => {
    if (live.has(r.key)) return;
    rows.splice(Math.min(i, rows.length), 0, { ...r, leaving: true });
  });
  return rows;
}

// ---------- departments: how a recent chat is shown ----------

/** Key of the string that says what a pending (undo window) message is doing. */
export const pendingLabelKeyOf = (kind: 'approve' | 'decline' | 'done' | 'option'): string => `waiting.pending.${kind}`;

// ---------- prerequisites (5.14) ----------

export type PrereqMark = 'done' | 'action' | 'failed' | 'checking' | 'waiting';

/**
 * The mark of one prerequisite row. done: all good. action: something the user must do (install, sign in).
 * failed: the check itself failed, or an install or sign-in went wrong. checking: a check, install or sign-in is running.
 * waiting: cannot be checked yet (it depends on another step).
 */
export function prereqMark(id: PrereqId, p: PrereqStatus, signIn: SignInState, pluginAction: PluginActionState | null, rechecking = false): PrereqMark {
  const ok = prereqChecks(p).find((c) => c.id === id)?.ok ?? null;
  if (id === 'signin') {
    if (signIn.running) return 'checking';
    if (ok === true) return 'done';
    if (signIn.error) return 'failed';
    if (ok === null) return 'waiting';
    return rechecking ? 'checking' : 'action';
  }
  if (id === 'plugin') {
    if (pluginAction?.running && pluginAction.action === 'install' && !pluginAction.background) return 'checking';
    if (ok === true) return 'done';
    if (pluginAction?.error || p.plugin?.state === 'unknown') return 'failed';
    if (ok === null) return 'waiting';
    return rechecking ? 'checking' : 'action';
  }
  if (ok === true) return 'done';
  return rechecking ? 'checking' : 'action';
}

/** The string key of the words that say the state of a row. */
export const prereqMarkKey = (m: PrereqMark): string => `prereq.status.${m}`;

/** When an item is due (with how late it is) and since when it waits, as one line; undefined when it says neither. */
export function whenLabel(item: Pick<WaitingItem, 'due' | 'since'>): string | undefined {
  const day = dayLabel(item.since);
  const due = dueDisplay(item.due);
  if (!due) return day ? t('waiting.focus.since', { date: day, age: ageText(item.since) }) : undefined;
  if (due.overdue)
    return day ? t('waiting.focus.overdue', { due: due.label, overdue: due.text, date: day }) : t('waiting.focus.overdueOnly', { due: due.label, overdue: due.text });
  return day ? t('waiting.focus.due', { due: due.text, date: day }) : due.text;
}

/** An item's name as plain text: its bold title, else its text. */
export const itemTitle = (item: Pick<WaitingItem, 'title' | 'text'>): string => stripMarkdown(item.title ?? item.text);
