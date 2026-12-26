// Scenes of the results of answers (the `result-*` shots): documents, a picture, a page, a PDF, a file that is gone, one too large, one
// outside the org, a card's menu and "Show n more". Made up: a small shop's launch plan.
import type { ResultView, ThreadEntry } from '../../src/shared/types';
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
    scene('result-page', state('Is the sign-up page ready?', 'The sign-up page is ready.', [page])),
    scene('result-pdf', state('I need the flyer for the printer.', 'The flyer is ready to print.', [flyer])),
    scene('result-missing', state('Where is the delivery calendar?', 'This is the one I wrote last week.', [gone])),
    scene('result-too-large', state('Send me the photo of the street.', 'This is the photo.', [huge])),
    scene('result-outside', state('And the old prices?', 'They are in this file.', [outside])),
    scene('result-menu', state('What is ready?', 'The plan is ready.', [plan]), [{ click: { selector: '.ds-result-card__more button' } }, { waitFor: '.ds-menu__item' }]),
    scene('result-focus', state('What is ready?', 'The plan is ready.', [plan, front]), [{ focus: { selector: '.ds-result-card__open' } }]),
  ];
}
