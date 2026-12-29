// The store of "Find my streams": `<dataDir>/orgs/<orgId>/streams.json` (schema `stream-find/1`). It holds the run, the facts it reads (taken at the
// start, so a continued run reads the same parts), the subjects found so far and the suggestions. Nothing of it is in the hq.
import path from 'node:path';
import { own } from '../../shared/own';
import { isStreamSlug, type StreamFindStatus } from '../../shared/streams';
import { readJsonFile, writeFileAtomic } from '../skills/safe-fs';
import type { Proposal, Suggestion } from './suggest';

export const STREAMS_STORE_SCHEMA = 'stream-find/1';
const STORE_CAP = 16 * 1024 * 1024;

export interface StreamsStore {
  schema: typeof STREAMS_STORE_SCHEMA;
  status: StreamFindStatus;
  /** Parts read. */
  done: number;
  total: number;
  error: string | null;
  model: string | null;
  incomplete: boolean;
  snapshot: { head: string[]; parts: string[][] } | null;
  /** The subjects found so far, as the model gave them. */
  found: Proposal[];
  /** The first part (0-based) whose answer was cut, and the subjects found before it: where a retry starts. */
  cut: { part: number; found: Proposal[] } | null;
  suggestions: Suggestion[];
}

export const streamsFile = (dataDir: string, orgId: string): string => path.join(dataDir, 'orgs', orgId, 'streams.json');

export const emptyStreamsStore = (): StreamsStore => ({ schema: STREAMS_STORE_SCHEMA, status: 'none', done: 0, total: 0, error: null, model: null, incomplete: false, snapshot: null, found: [], cut: null, suggestions: [] });

const STATUSES: readonly StreamFindStatus[] = ['none', 'running', 'paused', 'failed', 'ready', 'nothing'];
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 100_000 ? v : 0);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const objects = (v: unknown): Proposal[] => (Array.isArray(v) ? v.filter(isObject).slice(0, 1000) : []);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

function suggestionOf(v: unknown): Suggestion | null {
  if (!isObject(v)) return null;
  const get = (key: string): unknown => own(v, key);
  const id = text(get('id'), 20);
  const slug = get('slug');
  const title = text(get('title'), 200);
  const question = text(get('question'), 500);
  const about = text(get('about'), 500);
  const line = text(get('line'), 500);
  const words = get('keywords');
  const facts = get('facts');
  if (!id || !isStreamSlug(slug) || !title || !question || !about || !line || !strings(words) || !strings(facts)) return null;
  const doneWhen = text(get('doneWhen'), 500);
  const similarTo = get('similarTo');
  return { id, slug, title, question, about, line, keywords: words, facts, ...(doneWhen ? { doneWhen } : {}), ...(isStreamSlug(similarTo) ? { similarTo } : {}) };
}

/** The store as stored; an empty one for a missing, unreadable or foreign file. Never throws. */
export function readStreamsStore(file: string): StreamsStore {
  const raw = readJsonFile<unknown>(file, null, STORE_CAP);
  if (!isObject(raw) || own(raw, 'schema') !== STREAMS_STORE_SCHEMA) return emptyStreamsStore();
  const status = own(raw, 'status');
  const snap = own(raw, 'snapshot');
  const head = isObject(snap) ? own(snap, 'head') : undefined;
  const parts = isObject(snap) ? own(snap, 'parts') : undefined;
  const snapshot = strings(head) && Array.isArray(parts) && parts.length > 0 && parts.every(strings) ? { head, parts } : null;
  const cut = own(raw, 'cut');
  const suggestions = own(raw, 'suggestions');
  const model = own(raw, 'model');
  const error = own(raw, 'error');
  const total = count(own(raw, 'total'));
  return {
    schema: STREAMS_STORE_SCHEMA,
    status: STATUSES.includes(status as StreamFindStatus) ? (status as StreamFindStatus) : 'none',
    done: Math.min(count(own(raw, 'done')), total),
    total,
    error: typeof error === 'string' ? error.slice(0, 100) : null,
    model: typeof model === 'string' ? model.slice(0, 200) : null,
    incomplete: own(raw, 'incomplete') === true,
    snapshot,
    found: objects(own(raw, 'found')),
    cut: isObject(cut) && snapshot ? { part: Math.min(count(own(cut, 'part')), snapshot.parts.length - 1), found: objects(own(cut, 'found')) } : null,
    suggestions: (Array.isArray(suggestions) ? suggestions : []).flatMap((s) => suggestionOf(s) ?? []),
  };
}

/** Atomic write. False on any problem. */
export function writeStreamsStore(file: string, store: StreamsStore): boolean {
  return writeFileAtomic(file, JSON.stringify(store) + '\n');
}
