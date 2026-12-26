// Scenes of the results of answers (the `result-*` shots): documents, a picture, a page, a PDF, a file that is gone, one too large, one
// outside the org, a card's menu and "Show n more"; and the `result-panel-*` shots of what opens beside the chat: a document, an answer's
// picture with its pager and full screen, the messages, loading, a file gone while open and the Panel tab. Made up: a small shop's launch plan.
import type { PictureView, ResultContent, ResultView, ThreadEntry } from '../../src/shared/types';
import type { Scene, SceneState, Step } from './scenes';
import type { TimelineHelpers } from './timeline-scenes';

const picture = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="149" height="112" viewBox="0 0 149 112"><rect width="149" height="112" fill="#14532d"/><rect x="30" y="50" width="90" height="62" fill="#fef3c7"/><path d="M22 52 L75 20 L128 52 Z" fill="#f59e0b"/><rect x="64" y="76" width="22" height="36" fill="#14532d"/></svg>',
)}`;

interface Made {
  title: string;
  path: string;
  view?: Partial<ResultView>;
}

const link = (m: Made): string => `[${m.title}](coa:result/${m.path})`;
const views = (made: Made[]): ResultView[] =>
  made.map((m, i) => ({
    n: i + 1,
    title: m.title,
    fileName: m.path.split('/').pop()!,
    kind: 'document',
    state: 'ok',
    size: 4200,
    changedAt: '2026-01-05T10:46:00',
    opens: 'panel',
    canOpen: true,
    ...m.view,
  }));

const plan: Made = { title: 'Launch plan for the shop', path: 'plans/launch.md', view: { excerpt: 'We open on the first Saturday of March with a small range and one opening offer.' } };
const prices: Made = { title: 'Price list', path: 'plans/prices.md', view: { excerpt: 'Twelve products, three price levels.' } };
const suppliers: Made = { title: 'Suppliers to call first, with what to ask each of them before we order anything', path: 'plans/suppliers.md', view: { excerpt: 'Four suppliers are close enough to deliver twice a week.' } };
const hours: Made = { title: 'Opening hours', path: 'plans/hours.md', view: { excerpt: 'Closed on Mondays.' } };
const budget: Made = { title: 'Budget for the first month', path: 'plans/budget.md', view: { excerpt: 'Rent and stock are most of it.' } };
const front: Made = { title: 'Shop front, first idea', path: 'design/front.png', view: { kind: 'picture', thumbnail: picture } };
const page: Made = { title: 'Sign-up page', path: 'design/signup/index.html', view: { kind: 'page', canOpen: undefined } };
const flyer: Made = { title: 'Flyer to print', path: 'design/flyer.pdf', view: { kind: 'pdf', opens: 'app' } };
const gone: Made = { title: 'Delivery calendar', path: 'plans/deliveries.md', view: { state: 'missing', opens: 'none', size: null, changedAt: null, canOpen: undefined } };
const huge: Made = { title: 'Photo of the street', path: 'design/street.png', view: { kind: 'picture', state: 'tooLarge', opens: 'app', size: 14 * 1024 * 1024 } };
const outside: Made = { title: 'Old price list', path: '/tmp/old-prices.md', view: { state: 'outside', opens: 'none', size: null, changedAt: null, canOpen: undefined } };

const drawing = (w: number, h: number, body: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="sans-serif">${body}</svg>`)}`;
const sign = (fill: string, words: string): string => drawing(640, 420, `<rect width="640" height="420" fill="${fill}"/><rect x="120" y="120" width="400" height="180" rx="16" fill="#fef3c7"/><text x="320" y="225" font-size="48" text-anchor="middle" fill="#111827">${words}</text>`);

const planText = [
  '# Launch plan for the shop',
  '',
  'We open on the first Saturday of March with a small range and one opening offer.',
  '',
  '## Before we open',
  '',
  '- Order the first stock by the end of January',
  '- Print the flyer and the two signs',
  '- Agree the opening hours with the landlord',
  '',
  '![The shop front](front.png)',
  '',
  '## The first month',
  '',
  '| Week | What happens | Who |',
  '| --- | --- | --- |',
  '| 1 | Opening offer, two evenings open late | Ada |',
  '| 2 | First restock, ask customers what is missing | Max |',
  '| 3 | Small ad in the local paper | Lena |',
  '',
  '![A map that was not found](map.png)',
  '',
  'The [list of suppliers](https://example.com/suppliers) is kept apart. We look at the numbers again at the end of March.',
].join('\n');

const signs: Array<{ path: string; name: string; alt: string; src: string }> = [
  { path: 'design/sign-a.png', name: 'Green sign', alt: 'A green window sign that says Open', src: sign('#14532d', 'Open') },
  { path: 'design/sign-b.png', name: 'Blue sign', alt: 'A blue window sign that says Open Saturday', src: sign('#1e3a8a', 'Open Saturday') },
  { path: 'design/sign-c.png', name: 'Plum sign', alt: 'A plum window sign that says Welcome', src: sign('#581c87', 'Welcome') },
];
const signViews: PictureView[] = signs.map((s, i) => ({ n: i + 1, number: i + 1, src: s.path, alt: s.alt, title: s.name, name: s.name, block: true, status: 'ready', width: 640, height: 420, scalable: false, backing: null, hasFile: true }));

/**
 * In the app the page is a native view of the main process, which this harness has none of: these scenes draw a stand-in of a page
 * in its place, only for the picture. What is around it is the app's own.
 */
const standInPage = `(() => {
  const page = document.createElement('div');
  page.style.cssText = 'block-size:100%;box-sizing:border-box;overflow:hidden;background:#fdf6e3;color:#1f2933;padding:32px;font:16px sans-serif';
  page.innerHTML = '<h1 style="margin:0 0 8px;font-size:28px">Corner Shop opens in March</h1><p style="margin:0 0 24px">Leave your name and we will tell you the day.</p><p style="margin:0 0 6px">Your name</p><div style="border:1px solid #9aa5b1;background:#fff;block-size:36px;max-inline-size:280px;margin:0 0 16px"></div><div style="display:inline-block;background:#14532d;color:#fff;padding:10px 20px">Tell me</div>';
  document.querySelector('.result-page').appendChild(page);
  return true;
})()`;

function pageScenes(orgId: string, state: (question: string, intro: string, made: Made[], patch?: Partial<SceneState>) => SceneState): Scene[] {
  const content = (version: string): Record<string, ResultContent> => ({ 'cos|r|1': { kind: 'page', fileName: 'index.html', size: 4200, changedAt: '2026-01-05T10:46:00', version } });
  const gone = views([{ ...page, view: { ...page.view, state: 'missing', opens: 'none', size: null, changedAt: null } }]);
  const scene = (name: string, patch: Partial<SceneState>, after: Step[], drawn = true): Scene => ({
    name: `result-page${name}`,
    state: state('Is the sign-up page ready?', 'The sign-up page is ready.', [page], { resultContents: content('v1'), pageOpened: { state: 'ok', id: 1, version: 'v1', blocked: false }, ...patch }),
    steps: [
      { waitFor: '.ds-result-card' },
      { wait: 500 },
      { click: { selector: '.ds-result-card__open' } },
      { waitFor: '.ds-result-preview__head' },
      ...(drawn ? [{ waitFor: '.result-page' }, { measure: { as: 'stand-in', script: standInPage } }] : []),
      ...after,
      { wait: 700 },
    ],
    now: '2026-01-05T15:00:00',
  });
  return [
    scene('', {}, []),
    scene('-new-version', { resultContents: content('v2') }, []),
    scene('-internet', { pageOpened: { state: 'ok', id: 1, version: 'v1', blocked: true } }, []),
    scene('-stopped', { pageOpened: { state: 'stopped' } }, [{ waitFor: '.ds-result-preview .ds-empty' }], false),
    scene('-gone', { resultsLater: { 'cos|r': gone } }, [{ emit: { type: 'result-changed', orgId, threadId: 'cos', entryId: 'r', n: 1, state: 'missing' } }, { waitFor: '.ds-result-preview .ds-banner' }]),
  ];
}

/** What opens beside the chat. */
function panelScenes(h: TimelineHelpers, state: (question: string, intro: string, made: Made[], patch?: Partial<SceneState>) => SceneState): Scene[] {
  const scene = (name: string, s: SceneState, steps: Step[]): Scene => ({ name: `result-panel-${name}`, state: s, steps: [...steps, { wait: 700 }], now: '2026-01-05T15:00:00' });
  const open: Step[] = [{ waitFor: '.ds-result-card' }, { wait: 500 }, { click: { selector: '.ds-result-card__open' } }, { waitFor: '.ds-result-preview__head' }];
  const content: Record<string, ResultContent> = { 'cos|r|1': { kind: 'document', text: planText, version: '1', pictures: [{ src: 'front.png', dataUrl: sign('#7c2d12', 'Corner Shop') }, { src: 'map.png', dataUrl: null }] } };
  const plans = (patch: Partial<SceneState> = {}) => state('Is the launch plan ready?', 'The plan is ready.', [plan], { resultContents: structuredClone(content), ...patch });
  const later = (view: Partial<ResultView>) => ({ 'cos|r': views([{ ...plan, view: { ...plan.view, ...view } }]) });
  const gone: Partial<ResultView> = { state: 'missing', opens: 'none', size: null, changedAt: null, canOpen: undefined };
  const picturesState = (): SceneState =>
    h.base(
      h.cosThread({
        entries: [
          { id: 'q', kind: 'user', author: 'You', text: 'Can I see the signs for the window?', time: '2026-01-05T10:47:00' },
          { id: 'r', kind: 'assistant', author: 'Ada', text: `Three signs to choose from.\n\n${signs.map((s) => `![${s.alt}](${s.path} "${s.name}")`).join('\n\n')}`, time: '2026-01-05T10:47:00', pictures: true },
        ],
      }),
      { settings: { ...h.settings }, results: {}, pictures: { 'cos|r': signViews }, pictureData: Object.fromEntries(signs.map((s, i) => [`r|${i + 1}`, s.src])) },
    );
  const openSign: Step[] = [{ waitFor: '.ds-picture__stage' }, { wait: 500 }, { click: { selector: 'button.ds-picture__stage', index: 1 } }, { waitFor: '.result-picture img' }];
  // Opened by itself once a turn ends: the card is marked open, the composer keeps the focus. Below 1280 only the card is there.
  const itself = (name: string, question: string, answer: Extract<Step, { emit: unknown }>['emit'], patch: Partial<SceneState>): Scene => {
    const busy = (on: boolean): Step => ({ emit: { type: 'thread-state', state: { orgId: h.org, threadId: 'cos', busy: on, handoffsWaiting: 0 } } });
    const start = h.base(h.cosThread({ entries: [{ id: 'q', kind: 'user', author: 'You', text: question, time: '2026-01-05T10:47:00' }] }), { settings: { ...h.settings }, ...patch });
    // The harness window is never shown, so it never counts as active.
    const active: Step = { measure: { as: 'active', script: '(document.hasFocus = () => true, true)' } };
    return scene(`itself-${name}`, start, [{ wait: 500 }, active, { focus: { selector: '.thread textarea' } }, busy(true), { wait: 100 }, { emit: answer }, busy(false), { wait: 1500 }]);
  };
  const answered = (text: string, pictures?: true): Extract<Step, { emit: unknown }>['emit'] => ({
    type: 'thread-entry',
    orgId: h.org,
    threadId: 'cos',
    entry: { id: 'r', kind: 'assistant', author: 'Ada', text, time: '2026-01-05T10:47:00', ...(pictures ? { pictures } : {}) },
  });
  const [sign1] = signs;
  return [
    itself('document', 'Is the launch plan ready?', answered(`The plan is ready.\n\n- ${link(plan)}`), { results: { 'cos|r': views([{ ...plan, view: { ...plan.view, fileId: 'plan' } }]) }, resultContents: structuredClone(content) }),
    itself('picture', 'Can I see the sign for the window?', answered(`Here is the sign.\n\n![${sign1.alt}](${sign1.path} "${sign1.name}")`, true), {
      results: {},
      pictures: { 'cos|r': [{ ...signViews[0], number: null, fileId: 'sign', changedAt: '2026-01-05T10:46:00', size: 4200 }] },
      pictureData: { 'r|1': sign1.src },
    }),
    scene('document', plans(), open),
    scene('picture', picturesState(), openSign),
    scene('picture-full', picturesState(), [...openSign, { wait: 400 }, { click: { selector: '.ds-result-preview__actions button[aria-label="Enlarge"]' } }, { waitFor: '.ds-lightbox' }]),
    scene('missing', plans({ resultsOnOpen: later(gone) }), [...open, { waitFor: '.ds-result-preview .ds-empty' }]),
    scene('too-large', plans({ resultsOnOpen: later({ state: 'tooLarge', opens: 'app', size: 3 * 1024 * 1024 }) }), [...open, { waitFor: '.ds-result-preview .ds-empty' }]),
    scene('loading', plans({ resultContents: {} }), open),
    scene('file-gone', plans({ resultsLater: later(gone) }), [...open, { waitFor: '.result-picture, .ds-result-preview__body .ds-markdown' }, { emit: { type: 'result-changed', orgId: h.org, threadId: 'cos', entryId: 'r', n: 1, state: 'missing' } }, { waitFor: '.ds-result-preview .ds-banner' }]),
    scene('panel-tab', plans(), [...open, { wait: 300 }, { click: { selector: '.ds-result-preview__tabs [role="tab"]', text: 'Panel' } }]),
  ];
}

export function resultScenes(h: TimelineHelpers): Scene[] {
  const at = (id: string, kind: ThreadEntry['kind'], text: string): ThreadEntry => ({ id, kind, author: kind === 'user' ? 'You' : 'Ada', text, time: '2026-01-05T10:47:00' });
  const state = (question: string, intro: string, made: Made[], patch: Partial<SceneState> = {}): SceneState =>
    h.base(h.cosThread({ entries: [at('q', 'user', question), at('r', 'assistant', `${intro}\n\n${made.map((m) => `- ${link(m)}`).join('\n')}`)] }), {
      settings: { ...h.settings },
      results: { 'cos|r': views(made) },
      ...patch,
    });
  const scene = (name: string, s: SceneState, steps: Step[] = [], extra: Partial<Scene> = {}): Scene => ({ name, state: s, steps: [{ waitFor: '.ds-result-card' }, { wait: 500 }, ...steps], now: '2026-01-05T15:00:00', ...extra });
  const seen = { [`coa.resultSeen.${h.org}`]: JSON.stringify([['plans/prices.md', '2026-01-02T09:00:00']]) };
  const documents = state('What is ready for the launch?', 'The plan and its parts are ready.', [plan, prices, suppliers, hours, budget]);
  return [
    scene('result-documents', documents, [], { storage: seen }),
    scene('result-more', documents, [{ click: { selector: '.result-cards > button' } }, { wait: 300 }], { storage: seen, height: 900 }),
    scene('result-picture', state('Can I see the shop front?', 'Here is a first idea for the front.', [front])),
    scene('result-card-page', state('Is the sign-up page ready?', 'The sign-up page is ready.', [page])),
    ...pageScenes(h.org, state),
    scene('result-pdf', state('I need the flyer for the printer.', 'The flyer is ready to print.', [flyer])),
    scene('result-missing', state('Where is the delivery calendar?', 'This is the one I wrote last week.', [gone])),
    scene('result-too-large', state('Send me the photo of the street.', 'This is the photo.', [huge])),
    scene('result-outside', state('And the old prices?', 'They are in this file.', [outside])),
    scene('result-menu', state('What is ready?', 'The plan is ready.', [plan]), [{ click: { selector: '.ds-result-card__more button' } }, { waitFor: '.ds-menu__item' }]),
    scene('result-focus', state('What is ready?', 'The plan is ready.', [plan, front]), [{ focus: { selector: '.ds-result-card__open' } }]),
    ...panelScenes(h, state),
  ];
}
