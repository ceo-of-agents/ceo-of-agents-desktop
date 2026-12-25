// The only module that writes in the hq for a recording: `company/state.md` and an existing record of `company/scheduled/`,
// whose id is the one expected. No path comes from a model: a slug is the name of a record that was read, held to a pattern.
// Each write reads, computes and writes in one synchronous step, never through a link.
import { parseOrgYaml } from '../hq/parse';
import { openScheduledItem, putScheduledItem, type OpenItem, type ScheduledItem } from '../hq/pending-write';
import { readHqText, writeHqText } from '../skills/safe-fs';
import { MAX_RECORD_BYTES, RECORD_DIR, withResults, type NewResults } from './record';

const STATE = ['company', 'state.md'];
const MAX_STATE_BYTES = 1024 * 1024;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
/** README is no record, and Windows keeps the others for devices. */
const NOT_A_SLUG = /^(readme|con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export const isRecordSlug = (slug: string): boolean => SLUG.test(slug) && !NOT_A_SLUG.test(slug);

function textOf(hq: string, rel: readonly string[], cap: number): string | null {
  const read = readHqText(hq, rel, cap);
  // A file that is not UTF-8 would not be written back as it was.
  return read.kind === 'ok' && !read.text.includes('\uFFFD') ? read.text : null;
}

export function orgOf(hq: string): { id: string; chat: string; files: string } {
  const org = parseOrgYaml(textOf(hq, ['org.yaml'], MAX_STATE_BYTES) ?? '');
  const language = (v: string): string => (/^[A-Za-z][A-Za-z -]{1,30}$/.test(v) ? v : 'en');
  return { id: org.id, chat: language(org.chatLanguage), files: language(org.filesLanguage) };
}

export function openItemOf(hq: string, slug: string): OpenItem | null {
  const text = textOf(hq, STATE, MAX_STATE_BYTES);
  return text === null || !isRecordSlug(slug) ? null : openScheduledItem(text, orgOf(hq).id, slug);
}

/** Adds or rewrites the waiting item of a task. */
export function writeItem(hq: string, slug: string, item: Omit<ScheduledItem, 'orgId' | 'slug'>): boolean {
  const text = textOf(hq, STATE, MAX_STATE_BYTES);
  if (text === null || !isRecordSlug(slug)) return false;
  const next = putScheduledItem(text, { ...item, orgId: orgOf(hq).id, slug });
  return next !== null && (next === text || writeHqText(hq, STATE, next));
}

const recordRel = (slug: string): string[] => [...RECORD_DIR, `${slug}.md`];

/** Whether the record of a task can take these runs, with nothing written. */
export function canWriteResults(hq: string, slug: string, change: NewResults): boolean {
  const text = isRecordSlug(slug) ? textOf(hq, recordRel(slug), MAX_RECORD_BYTES) : null;
  return text !== null && withResults(slug, text, change) !== null;
}

/** Adds runs to the record of a task, which is there already. */
export function writeResults(hq: string, slug: string, change: NewResults): boolean {
  const text = isRecordSlug(slug) ? textOf(hq, recordRel(slug), MAX_RECORD_BYTES) : null;
  const next = text === null ? null : withResults(slug, text, change);
  return next !== null && (next === text || writeHqText(hq, recordRel(slug), next));
}
