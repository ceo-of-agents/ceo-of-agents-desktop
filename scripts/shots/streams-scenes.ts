// Scenes of the Streams section and of the view of one stream (the `streams-*` shots). An invented bakery, "Lumen Bakery"; the page
// clock is fixed, so the dates on the rows never change from one run to the next.
import type { Scene, SceneState, Step } from './scenes';
import type { TimelineHelpers } from './timeline-scenes';
import type { StreamDetail, StreamFind, StreamsInfo, StreamSummary } from '../../src/shared/streams';
import { EMPTY_STREAM_FIND } from '../../src/shared/streams';
import type { ChaptersInfo } from '../../src/shared/chapters';
import type { ThreadEntry, WaitingEntry } from '../../src/shared/types';

const NOW = '2026-12-29T15:00:00';

const row = (slug: string, title: string, day: string, line: string | null, extra: Partial<StreamSummary> = {}): StreamSummary => ({ slug, title, line, lineAsOf: day, opened: '2026-10-02', lastEvent: day, ...extra });

const OPEN: StreamSummary[] = [
  row('supplier-renewal', 'Supplier renewal', '2026-12-27', 'Two of three contracts signed: flour is missing.', { items: ['LUM-A2'] }),
  row('second-shop', 'Second shop', '2026-12-22', 'Site chosen, waiting for the permit from the town hall.'),
  row('spring-menu', 'Spring menu', '2026-12-18', 'Twelve recipes tried, eight approved.'),
  row('website-orders', 'Website and online orders for holidays, weddings and the two weekly markets', '2026-12-11', 'Platform chosen, the product photos are still missing and the delivery area has to be agreed with the courier.'),
  row('hiring', 'Hiring for the night shift', '2026-12-04', 'Two interviews done, the third is booked.'),
  row('oven', 'New oven', '2026-11-20', null, { opened: '2026-11-20', lastEvent: null }),
  row('opening-hours', 'Opening hours', '2026-11-02', 'Trying a 7:00 opening for one month.'),
  row('loyalty-card', 'Loyalty card', '2025-12-15', 'On hold until after the second shop opens.'),
];

const aliases = Object.fromEntries(OPEN.map((s) => [s.slug, s.slug]));
const info = (patch: Partial<StreamsInfo> = {}): StreamsInfo => ({ state: 'ready', open: OPEN, everOpened: true, aliases, topicCount: 24, topicStreams: [], readOnly: false, find: EMPTY_STREAM_FIND, dismissed: false, ...patch });
const offer = (find: Partial<StreamFind> = {}, patch: Partial<StreamsInfo> = {}): StreamsInfo => info({ open: [], everOpened: false, find: { ...EMPTY_STREAM_FIND, ...find }, ...patch });

const SUGGESTED = [
  ['Milk supplier', 'New price list received, still to compare.'],
  ['Opening hours', 'Trying a 7:00 opening for one month.'],
  ['Website and online orders', 'Platform chosen, the product photos are missing.'],
  ['Hiring in the bakehouse', 'Two interviews done, the third is booked.'],
  ['Second shop', 'Site chosen, waiting for the permit.'],
  ['Spring menu', 'Twelve recipes tried, eight approved.'],
  ['New oven', 'Two quotes in, the third is late.'],
  ['Flour prices', 'Up twice since September.'],
  ['Farmers market stall', 'Saturday stall kept until March.'],
  ['Loyalty card', 'On hold until the second shop opens.'],
  ['Gluten free range', 'Lab test booked for January.'],
  ['Accountant handover', 'Books moved, one quarter still open.'],
];
const suggestions = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, title: SUGGESTED[i % SUGGESTED.length][0] + (i >= SUGGESTED.length ? ` (${Math.floor(i / SUGGESTED.length) + 1})` : ''), line: SUGGESTED[i % SUGGESTED.length][1], facts: 40 - i }));

const item = (code: string, title: string, patch: Partial<Extract<WaitingEntry, { code: string }>> = {}): WaitingEntry => ({ code, kind: 'A', urgency: 'normal', action: 'do', title, text: '', since: '2026-12-20', escalate: false, ...patch });
const WAITING: WaitingEntry[] = [
  item('LUM-A1', 'Sign the flour contract', { urgency: 'high', action: 'ok', due: '2026-12-30', stream: 'supplier-renewal' }),
  // No marker: the stream's page lists it.
  item('LUM-A2', 'Send the delivery hours to the dairy', { due: '2027-01-08' }),
];

const DETAIL: StreamDetail = {
  ...OPEN[0],
  events: [
    { date: '2026-12-27', kind: 'done', text: 'The dairy contract was signed.' },
    { date: '2026-12-20', kind: 'done', text: 'The sugar contract was signed.' },
    { date: '2026-12-14', kind: 'position', text: 'Ada proposed keeping the current flour mill for one more year, with a price review in June and a second quote kept as a fallback.' },
    ...Array.from({ length: 10 }, (_, i) => ({ date: `2026-11-${String(28 - i * 2).padStart(2, '0')}`, kind: 'fact' as const, text: `Quote ${10 - i} from a supplier was filed.` })),
  ],
  topics: ['flour-prices', 'dairy-contract', 'last-year-terms'],
};

// What the stream's page shows above the events: a short summary with its questions, and one of five long lines.
const DIGEST: NonNullable<StreamDetail['digest']> = {
  asOf: '2026-12-22',
  lines: [
    'Three suppliers have to sign again before January: flour, sugar and dairy.',
    'Sugar is signed on the same terms as last year.',
    'The flour mill asks for more, so a second quote is kept as a fallback.',
  ],
  questions: ['Who checks the second flour quote?', 'Does the dairy need a second delivery day?'],
  newer: 2,
};
const LONG_LINES = [
  'Three suppliers have to sign again before the end of January, flour, sugar and dairy, and the shop cannot plan the spring menu until all three prices are known.',
  'Sugar is signed on the same terms as last year, with delivery every other Monday and payment thirty days after the invoice, so nothing changes in the back room.',
  'The flour mill asks for about nine percent more since September, and Ada proposed keeping it for one more year with a price review in June and a second quote as a fallback.',
  'The dairy wants a fixed delivery window in the early morning, which works on weekdays but not on Saturdays, when the first batch is still in the oven at that hour.',
  'If the flour price is not agreed by the middle of January, the current stock lasts until the first week of February and the second mill needs ten days to deliver.',
];
const summarized = (patch: Partial<typeof DIGEST> = {}): StreamDetail => ({ ...DETAIL, digest: { ...DIGEST, ...patch } });

const entry = (id: string, kind: 'user' | 'assistant', text: string, time: string): ThreadEntry => ({ id, kind, author: kind === 'user' ? 'You' : 'Ada', text, time });
const ENTRIES: ThreadEntry[] = [
  entry('s1', 'user', 'How much did flour go up since September?', '2026-12-12T09:00:00'),
  entry('s2', 'assistant', 'Twice, about nine percent in all.', '2026-12-14T09:05:00'),
  entry('s3', 'user', 'And the dairy contract?', '2026-12-27T10:00:00'),
  entry('s4', 'assistant', 'Signed this morning.', '2026-12-27T10:05:00'),
];
const CHAPTERS: ChaptersInfo = {
  cards: [{ slug: 'last-year-terms', title: 'Terms agreed last year', schema: 'thread/2', theme: 'Suppliers', opened: '2026-09-03', updated: '2026-09-05' }] as ChaptersInfo['cards'],
  backfillChapters: [
    { slug: 'flour-prices', title: 'Flour prices', startEntryId: 's1', source: 'backfill' },
    { slug: 'dairy-contract', title: 'Dairy contract', startEntryId: 's3', source: 'backfill' },
  ],
  backfill: { status: 'none', mode: 'find', cap: '30d', fromEntryId: null, cursorEntryId: null, chunksDone: 0, chunksTotal: 0, startedAt: null, finishedAt: null, error: null },
  dismissed: true,
  periods: { summaries: {}, problems: [] },
};

export function streamsScenes(h: TimelineHelpers): Scene[] {
  const state = (streams: StreamsInfo, patch: Partial<SceneState> = {}, waiting: WaitingEntry[] = WAITING.slice(0, 1)): SceneState => {
    const s = h.base(h.cosThread({ entries: ENTRIES }), { chapters: CHAPTERS, streams: { info: streams, detail: { ok: true, stream: DETAIL } }, ...patch });
    s.views[h.org] = { ...s.views[h.org], waiting, org: { ...s.views[h.org].org, name: 'Lumen Bakery' }, codePrefix: 'LUM', hasStreams: true };
    s.orgs = [s.views[h.org].org];
    return s;
  };
  const scene = (name: string, st: SceneState, steps: Step[] = [{ wait: 500 }], extra: Partial<Scene> = {}): Scene => ({ name: `streams-${name}`, state: st, steps, now: NOW, height: 1000, ...extra });
  const width = (px: number) => ({ storage: { 'coa.sideWidth': String(px) } });
  const ready = { waitFor: '.streams' };
  const open: Step[] = [{ waitFor: '[data-stream-row="supplier-renewal"]' }, { click: { selector: '[data-stream-row="supplier-renewal"]' } }, { waitFor: '.stream-view__asof' }, { wait: 700 }];
  const summary = (name: string, patch: Partial<typeof DIGEST> = {}, steps: Step[] = open, extra: Partial<Scene> = {}) =>
    scene(`summary${name}`, state(info(), { streams: { info: info(), detail: { ok: true, stream: summarized(patch) } } }, WAITING.slice(0, 1)), steps, { height: 1300, ...extra });
  const button = (text: string): Step => ({ click: { selector: '.streams button', text } });
  const estimate = { ok: true as const, estimate: { topics: 24, calls: 3, inputTokens: 18500, outputTokens: 2100, model: 'sonnet' } };
  const chooser = (find: Partial<StreamFind>): SceneState => state(offer({ status: 'ready', ...find }));
  const tick = (i: number): Step => ({ click: { selector: '.streams-choose input[type="checkbox"]', index: i } });
  const banner = (name: string, streams: StreamsInfo) => scene(`banner-${name}`, state(streams), [ready, { waitFor: '.streams [data-banner]' }, { wait: 500 }]);

  return [
    scene('panel', state(info()), [ready, { wait: 600 }]),
    scene('panel-256', state(info()), [ready, { wait: 600 }], width(256)),
    scene('panel-480', state(info()), [ready, { wait: 600 }], width(480)),
    scene('panel-all', state(info()), [ready, button('Show all 8'), { wait: 500 }], { height: 1300 }),
    scene('panel-all-256', state(info()), [ready, button('Show all 8'), { wait: 500 }], { ...width(256), height: 1500 }),
    banner('offer', offer()),
    scene('banner-offer-256', state(offer()), [ready, { wait: 600 }], width(256)),
    banner('running', offer({ status: 'running', done: 2, total: 5 })),
    banner('paused', offer({ status: 'paused', done: 2, total: 5 })),
    banner('failed', offer({ status: 'failed', done: 2, total: 5, error: 'timeout' })),
    banner('ready', offer({ status: 'ready', suggestions: suggestions(12) })),
    banner('nothing', offer({ status: 'nothing' })),
    scene('empty', state(info({ open: [] })), [ready, { wait: 600 }]),
    scene('loading', state(info(), { streams: { hang: true } }), [ready, { wait: 600 }]),
    scene('unreadable', state(info({ state: 'unreadable', open: [] })), [ready, { wait: 600 }]),
    scene('one-unreadable', state(info({ open: [OPEN[0], row('old-contracts', 'Old contracts', '2026-12-01', null, { unreadable: true }), OPEN[1]] })), [ready, { wait: 600 }]),
    scene('estimate', state(offer(), { streams: { info: offer(), estimate } }), [ready, button('Find my streams'), { waitFor: '.ds-dialog' }, { wait: 600 }]),
    scene('choose', chooser({ suggestions: suggestions(12) }), [ready, button('Choose'), { waitFor: '.streams-choose' }, tick(0), tick(1), tick(3), { wait: 500 }]),
    scene('choose-34', chooser({ suggestions: suggestions(34), incomplete: true }), [ready, button('Choose'), { waitFor: '.streams-choose' }, { wait: 400 }, { scroll: { selector: '.ds-dialog__body', to: 'bottom' } }, { wait: 400 }]),
    scene('view', state(info(), {}, WAITING), open),
    scene('view-narrow', state(info(), {}, WAITING), open, { width: 960, height: 900 }),
    scene('view-empty', state(info(), { streams: { info: info(), detail: { ok: true, stream: { ...OPEN[1], events: [], topics: [] } } } }), [{ waitFor: '[data-stream-row="second-shop"]' }, { click: { selector: '[data-stream-row="second-shop"]' } }, { waitFor: '.stream-view__asof' }, { wait: 500 }]),
    scene('view-loading', state(info(), { streams: { info: info() } }), [{ waitFor: '[data-stream-row="supplier-renewal"]' }, { click: { selector: '[data-stream-row="supplier-renewal"]' } }, { waitFor: '.stream-view__loading' }, { wait: 600 }]),
    scene('view-unreadable', state(info(), { streams: { info: info(), detail: { ok: false, reason: 'unreadable' } } }), [{ waitFor: '[data-stream-row="supplier-renewal"]' }, { click: { selector: '[data-stream-row="supplier-renewal"]' } }, { waitFor: '.stream-view .ds-empty' }, { wait: 500 }]),
    scene('view-gone', state(info(), { streams: { info: info(), detail: { ok: false, reason: 'gone' } } }), [{ waitFor: '[data-stream-row="supplier-renewal"]' }, { click: { selector: '[data-stream-row="supplier-renewal"]' } }, { waitFor: '.stream-view .ds-empty' }, { wait: 500 }]),
    summary(''),
    summary('-long', { lines: LONG_LINES }),
    summary('-long-all', { lines: LONG_LINES }, [...open, { click: { selector: '.stream-view button', text: 'Show full summary' } }, { wait: 500 }]),
    // The narrowest window the shell allows, with the widest side panel it leaves room for.
    summary('-narrow', {}, open, { width: 960, height: 1600, ...width(480) }),
    summary('-changed', { newer: null }),
    scene('closed-toast', state(info(), {}, WAITING), [...open, { click: { selector: '.stream-view button', text: 'Close stream' } }, { waitFor: '.ds-toast' }, { wait: 800 }]),
    scene('focus', state(info(), {}, WAITING), [...open, { click: { selector: '[data-stream-item="LUM-A1"]' } }, { waitFor: '.ds-focus-view' }, { wait: 800 }]),
  ];
}
