// Scenes of the chat timeline (the `timeline-*` shots). The data is in timeline-data.ts; the page clock is fixed with `now`, so
// the period names ("This week", "Nov") and the rows never change from one run to the next.
import type { Scene, SceneState, Step } from './scenes';
import type { OrgId, Settings, ThreadInfo, TabInfo } from '../../src/shared/types';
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
  hit: '.ds-tl-hit',
  tab: '[role="tab"]',
  details: (title: string) => `.ds-timeline-topic-actions button[aria-label="Read the details: ${title}"]`,
  topicLink: '.ds-topic-link',
  dialog: '.ds-dialog',
};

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

  const scenes: Scene[] = [
    scene('timeline-closed-1440', tl('en', false), [{ waitFor: tlSel.railButton }, { wait: 500 }], { storage: sidePanelHidden }),
    scene('timeline-open-1440', tl('en', true), docked),
    scene('timeline-open-1280', tl('en', true), docked, { width: 1280, height: 800, storage: sidePanelHidden }),
    // 1000 px with the side panel open: no room to dock, the panel floats over the chat from a column button.
    scene('timeline-overlay-1000', tl('en', false), [{ waitFor: tlSel.railButton }, { click: { selector: tlSel.railButton, text: 'November' } }, { waitFor: tlSel.dockOpen }, { wait: 900 }], { width: 1000, height: 760 }),
    scene('timeline-more', tl('en', true), monthAsWeeks('November', '9-15 Nov')),
    scene('timeline-search', tl('en', true), [{ waitFor: tlSel.dockOpen }, { wait: 500 }, { type: { selector: tlSel.search, value: 'beta' } }, { waitFor: tlSel.hit }, { wait: 500 }], { height: 980 }),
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
