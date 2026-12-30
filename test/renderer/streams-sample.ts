// An invented org's streams, shared by the Streams tests.
import { EMPTY_STREAM_FIND, type StreamsInfo, type StreamSummary } from '../../src/shared/streams';
import type { WaitingItem } from '../../src/shared/types';

export const stream = (slug: string, title: string, day = '2026-12-20', extra: Partial<StreamSummary> = {}): StreamSummary => ({ slug, title, line: `Where ${title} stands.`, lineAsOf: day, opened: '2026-10-01', lastEvent: day, ...extra });

export const streams = (n: number): StreamSummary[] => Array.from({ length: n }, (_, i) => stream(`s${i + 1}`, `Stream ${i + 1}`, `2026-12-${String(28 - i).padStart(2, '0')}`));

export const infoOf = (open: StreamSummary[], patch: Partial<StreamsInfo> = {}): StreamsInfo => ({ state: 'ready', open, everOpened: open.length > 0, aliases: Object.fromEntries(open.map((s) => [s.slug, s.slug])), topicCount: 8, topicStreams: [], readOnly: false, find: EMPTY_STREAM_FIND, dismissed: false, ...patch });

export const waitingItem = (code: string, patch: Partial<WaitingItem> = {}): WaitingItem => ({ code, kind: 'A', urgency: 'normal', title: `Item ${code}`, text: '', since: '2026-12-01', escalate: false, action: 'do', ...patch });
