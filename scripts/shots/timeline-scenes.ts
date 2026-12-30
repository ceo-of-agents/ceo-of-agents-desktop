// Scenes of the chat timeline (the `timeline-*` shots). The data is in timeline-data.ts; the page clock is fixed with `now`, so
// the period names ("This week", "Nov") and the rows never change from one run to the next.
import type { Scene, SceneState, Step } from './scenes';
import type { OrgId, Settings, ThreadInfo, TabInfo, WaitingEntry } from '../../src/shared/types';
import { EMPTY_STREAM_FIND, type StreamsInfo, type StreamTopics } from '../../src/shared/streams';
import { TIMELINE_NOW, noTopicsSample, timelineSample, topicActionsSample, topicLinksSample, type TimelineSample } from './timeline-data';

/** What the scene builders of scenes.ts hand over (kept out of this file's imports to avoid a cycle). */
export interface TimelineHelpers {
  org: OrgId;
  base(thread: ThreadInfo, patch?: Partial<SceneState>): SceneState;
  cosThread(patch?: Partial<ThreadInfo>): ThreadInfo;
  tabThread(tabId: string, who: string, role: string, patch?: Partial<ThreadInfo>): ThreadInfo;
  tab(tabId: string, agent: string, persona: string, role: string, patch?: Partial<TabInfo>): TabInfo;
  settings: Settings;
}

export const tlSel = {
  railButton: '.ds-tl-rail__period',
  dock: '.tl-dock',
  dockOpen: '.tl-dock[data-open="true"]',
  period: '.ds-timeline-period .ds-section-head__toggle',
  topic: '.ds-timeline-topic',
  search: '.ds-tl-panel__search input',
  chips: '.ds-tl-panel__filters [role="group"]',
  hit: '.ds-tl-hit',
  tab: '[role="tab"]',
  details: (title: string) => `.ds-timeline-topic-actions button[aria-label="Read the details: ${title}"]`,
  topicLink: '.ds-topic-link',
  dialog: '.ds-dialog',
};

// The streams of the filter scenes: invented, over the topics of the sample. More than a row of chips can hold; "Beta launch" and
// "Hiring" share a topic, "Company setup" is closed, and some topics have no stream.
const inStream = (slug: string, title: string, topics: string[], closed = false): StreamTopics => ({ slug, title, topics, ...(closed ? { closed: true as const } : {}) });
const TOPIC_STREAMS: StreamTopics[] = [
  inStream('beta', 'Beta launch', ['beta-calendar', 'beta-price', 'beta-reviews', 'pilot-customer', 'pilot-contract', 'user-interviews', 'trial-length', 'trial-14-30']),
  inStream('website', 'Website', ['landing-structure', 'privacy-cookies', 'site-launch', 'press-kit', 'newsletter', 'email-domain']),
  inStream('hiring', 'Hiring', ['hire-designer', 'designer-interviews', 'designer-offer', 'q1-plan']),
  inStream('mobile', 'Mobile app', ['app-delay', 'app-icon', 'first-screen', 'sync-bug']),
  inStream('setup', 'Company setup', ['product-name', 'graphics-quote', 'invoicing'], true),
  inStream('pricing', 'Pricing and plans', ['student-discount', 'trial-14-30', 'q1-plan']),
  inStream('support', 'Customer support', ['support-tool', 'support-hours']),
  inStream('fair', 'Trade fair', ['trade-fair']),
];
const streamsInfo: StreamsInfo = {
  state: 'ready',
  open: TOPIC_STREAMS.filter((s) => !s.closed).map((s) => ({ slug: s.slug, title: s.title, line: null, lineAsOf: '2026-12-09', opened: '2026-09-01', lastEvent: '2026-12-09' })),
  everOpened: true,
  aliases: Object.fromEntries(TOPIC_STREAMS.map((s) => [s.slug, s.slug])),
  topicCount: 33,
  topicStreams: TOPIC_STREAMS,
  readOnly: false,
  find: EMPTY_STREAM_FIND,
  dismissed: false,
};
const ask = (code: string, title: string, stream: string): WaitingEntry => ({ code, kind: 'A', urgency: 'normal', action: 'ok', title, text: '', since: '2026-12-08', escalate: false, stream });
const STREAM_WAITING: WaitingEntry[] = [ask('APP-A1', 'Approve the offer to the designer', 'hiring'), ask('APP-A2', 'Read the pilot contract', 'beta'), ask('APP-A3', 'Pick the app icon', 'mobile')];

export function timelineScenes(h: TimelineHelpers): Scene[] {
  const sidePanelHidden = { [`coa.panelHidden.${h.org}`]: '1' };
  const tl = (lang: 'en' | 'it', open: boolean) => {
    const sample = timelineSample(lang);
    const state = h.base(h.cosThread({ entries: sample.entries }), { chapters: sample.chapters, settings: { ...h.settings, timelineOpen: open } });
    return state;
  };
  const scene = (name: string, state: SceneState, steps: Step[], extra: Partial<Scene> = {}): Scene => ({ name, state, steps, now: TIMELINE_NOW, width: 1440, height: 900, ...extra });
  const docked: Step[] = [{ waitFor: tlSel.dockOpen }, { wait: 900 }];
  // The week of 9 to 15 November, opened as in the tree: collapse the first row, open the month, open the week.
  const monthAsWeeks = (month: string, week: string): Step[] => [
    { waitFor: tlSel.dockOpen },
    { click: { selector: tlSel.period, index: 0 } },
    { click: { selector: tlSel.period, text: month } },
    { click: { selector: tlSel.period, text: week } },
    { wait: 700 },
  ];

  const chip = (text: string): Step => ({ click: { selector: `${tlSel.chips} button`, text } });
  const searchFor = (value: string): Step => ({ type: { selector: tlSel.search, value } });
  const streamed = (): SceneState => {
    const sample = timelineSample('en');
    const s = h.base(h.cosThread({ entries: sample.entries }), { chapters: sample.chapters, settings: { ...h.settings, timelineOpen: true }, streams: { info: streamsInfo } });
    s.views[h.org] = { ...s.views[h.org], waiting: STREAM_WAITING, codePrefix: 'APP', hasStreams: true };
    return s;
  };

  const filterScenes: Array<[string, Step[]]> = [
    ['timeline-no-filter', []],
    ['timeline-two-on', [chip('Beta launch'), chip('Hiring')]],
    ['timeline-filter-search', [chip('Beta launch'), searchFor('price'), { waitFor: tlSel.hit }]],
    ['timeline-no-match', [chip('Hiring'), searchFor('cookie')]],
  ];

  const scenes: Scene[] = [
    scene('timeline-closed-1440', tl('en', false), [{ waitFor: tlSel.railButton }, { wait: 500 }], { storage: sidePanelHidden }),
    scene('timeline-open-1440', tl('en', true), docked),
    scene('timeline-open-1280', tl('en', true), docked, { width: 1280, height: 800, storage: sidePanelHidden }),
    // 1000 px with the side panel open: no room to dock, the panel floats over the chat from a column button.
    scene('timeline-overlay-1000', tl('en', false), [{ waitFor: tlSel.railButton }, { click: { selector: tlSel.railButton, text: 'November' } }, { waitFor: tlSel.dockOpen }, { wait: 900 }], { width: 1000, height: 760 }),
    scene('timeline-more', tl('en', true), monthAsWeeks('November', '9-15 Nov')),
    scene('timeline-search', tl('en', true), [{ waitFor: tlSel.dockOpen }, { wait: 500 }, { type: { selector: tlSel.search, value: 'beta' } }, { waitFor: tlSel.hit }, { wait: 500 }], { height: 980 }),
    // The stream filter of the panel, beside waiting cards of the same streams: none on, two on, with a search, and no match.
    ...filterScenes.map(([name, steps]) => scene(name, streamed(), [{ waitFor: tlSel.dockOpen }, { waitFor: tlSel.chips }, { wait: 500 }, ...steps, { wait: 700 }])),
    // 960 px: the panel floats over the chat, opened from a column button, with one stream on.
    scene(
      'timeline-floating-960',
      streamed(),
      [{ waitFor: tlSel.railButton }, { click: { selector: tlSel.railButton, index: 0 } }, { waitFor: tlSel.dockOpen }, { waitFor: tlSel.chips }, { wait: 900 }, chip('Beta launch'), { wait: 700 }],
      { width: 960, height: 760, storage: sidePanelHidden },
    ),
    // The "+N" popover open over the list, with the streams that do not fit in the chip rows.
    scene('timeline-more-open', streamed(), [{ waitFor: tlSel.dockOpen }, { waitFor: tlSel.chips }, { wait: 500 }, chip('+'), { waitFor: '.ds-popover' }, { wait: 700 }]),
    // A jump to an October topic: the chat glides there, the message lands under the sticky line and flashes once.
    scene(
      'timeline-jump',
      tl('en', true),
      [{ waitFor: tlSel.dockOpen }, { click: { selector: tlSel.period, index: 0 } }, { click: { selector: tlSel.period, text: 'October' } }, { wait: 500 }, { click: { selector: tlSel.topic, text: 'Beta price' } }, { wait: 1100 }],
      { settleMs: 100 },
    ),
    // The chat window shots (area A), at the two supported widths: the timeline docked, and the topic line after a jump.
    ...[1280, 960].flatMap((w) => [
      // Pre-1.0 review: the rail closed (the column of periods), and the panel with a month opened as weeks.
      scene(`chat-timeline-closed-${w}`, tl('en', false), [{ waitFor: tlSel.railButton }, { wait: 500 }], { width: w, height: w === 1280 ? 820 : 760, storage: sidePanelHidden }),
      scene(
        `chat-timeline-weeks-${w}`,
        tl('en', w === 1280),
        w === 1280
          ? monthAsWeeks('November', '9-15 Nov')
          : [{ waitFor: tlSel.railButton }, { click: { selector: tlSel.railButton, index: 0 } }, ...monthAsWeeks('November', '9-15 Nov')],
        { width: w, height: w === 1280 ? 820 : 760, storage: sidePanelHidden },
      ),
      scene(`chat-timeline-open-${w}`, tl('en', w === 1280), w === 1280 ? docked : [{ waitFor: tlSel.railButton }, { click: { selector: tlSel.railButton, index: 0 } }, { waitFor: tlSel.dockOpen }, { wait: 900 }], { width: w, height: w === 1280 ? 820 : 760, storage: sidePanelHidden }),
      scene(`chat-topic-${w}`, tl('en', false), [{ waitFor: tlSel.railButton }, { click: { selector: tlSel.railButton, text: 'November' } }, { wait: 1400 }], { width: w, height: w === 1280 ? 820 : 760, storage: sidePanelHidden, settleMs: 200 }),
    ]),
    scene('timeline-it-content', tl('it', true), monthAsWeeks('November', '9-15 Nov')),
    // The column is one Tab stop, on the current period: November is two arrow presses below it.
    scene('timeline-tooltip', tl('en', false), [{ waitFor: tlSel.railButton }, { focus: { selector: tlSel.railButton } }, { press: 'Down' }, { press: 'Down' }, { waitFor: `${tlSel.railButton}[aria-label^="November"]:focus-visible ~ [role="tooltip"]:not([hidden])` }, { wait: 400 }], { storage: sidePanelHidden }),
  ];

  // A department chat: no column, no sticky line, nothing of the timeline.
  const max = h.tab('t1', 'max', 'Max', 'Engineering');
  const sample = timelineSample('en');
  const dept = h.base(h.cosThread({ entries: sample.entries }), {
    chapters: sample.chapters,
    settings: { ...h.settings, timelineOpen: true },
    tabs: { [h.org]: [max] },
    threads: {
      [`${h.org}|cos`]: h.cosThread({ entries: sample.entries }),
      [`${h.org}|tab:t1`]: h.tabThread('t1', 'Max', 'Engineering', {
        entries: [
          { id: 'd1', kind: 'user', author: 'You', text: 'Can you check why the export button is slow on long notes?', time: new Date('2026-12-10T14:20:00').toISOString() },
          { id: 'd2', kind: 'assistant', author: 'Max', text: 'The export builds the whole file before it starts the download. I will stream it in chunks and measure again.', time: new Date('2026-12-10T14:22:00').toISOString() },
        ],
      }),
    },
  });
  scenes.push(scene('timeline-department', dept, [{ click: { selector: tlSel.tab, text: 'Max' } }, { waitFor: '.thread-body' }, { wait: 600 }]));
  // The two actions of a topic ("Read the details", "Go to chat") in the panel, the details dialog and the links inside messages.
  const from = (sample: TimelineSample, open: boolean) => h.base(h.cosThread({ entries: sample.entries }), { chapters: sample.chapters, settings: { ...h.settings, timelineOpen: open } });
  const floating: Step[] = [{ waitFor: tlSel.railButton }, { click: { selector: tlSel.railButton, index: 0 } }, { waitFor: tlSel.dockOpen }, { wait: 900 }];
  const narrow = { width: 960, height: 760, storage: sidePanelHidden };
  const actions = topicActionsSample();
  scenes.push(
    scene('timeline-topic-actions-1280', from(actions, true), docked, { width: 1280, height: 820, storage: sidePanelHidden }),
    // This week first (snap), then a week nested in a month, where the title is narrowest.
    scene('timeline-topic-actions-960', from(actions, false), [...floating, { snap: 'thisweek' }, ...monthAsWeeks('November', '9-15 Nov')], narrow),
    scene('timeline-topic-details-960', from(actions, false), [...floating, { click: { selector: tlSel.details('Free trial: 14 or 30 days') } }, { waitFor: tlSel.dialog }, { wait: 700 }], narrow),
    scene('timeline-topic-details-unavailable', from(actions, false), [...floating, { click: { selector: tlSel.details('Office move') } }, { waitFor: tlSel.dialog }, { wait: 700 }], narrow),
    ...[1280, 960].map((w) => scene(`chat-topic-links-${w}`, from(topicLinksSample(), false), [{ waitFor: tlSel.topicLink }, { wait: 900 }], { width: w, height: w === 1280 ? 820 : 760 })),
    scene('timeline-empty', from(noTopicsSample(), true), docked, { width: 1280, height: 820, storage: sidePanelHidden }),
  );
  return scenes;
}
