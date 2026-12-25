// Scenes of the pictures in answers (the `pictures-*` shots): one, three numbered, very wide, a dark drawing with no background, every
// problem state, a picture being made, a link in a sentence, full screen, and the reading position while a picture arrives. Made up.
import type { PictureView, ThreadEntry } from '../../src/shared/types';
import type { Scene, SceneState, Step } from './scenes';
import type { TimelineHelpers } from './timeline-scenes';

/** A drawing as the app's copies reach the window, as a data: URL. */
const svg = (w: number, h: number, body: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="sans-serif">${body}</svg>`)}`;

const bars = (w: number, h: number, title: string, values: number[], fill: string): string =>
  svg(
    w,
    h,
    `<rect width="${w}" height="${h}" fill="#1f2937"/><text x="24" y="36" font-size="22" fill="#f3f4f6">${title}</text>` +
      values
        .map((v, i) => {
          const gap = (w - 48) / values.length;
          const height = (v / Math.max(...values)) * (h - 110);
          return `<rect x="${24 + i * gap}" y="${h - 40 - height}" width="${gap * 0.66}" height="${height}" fill="${fill}"/><text x="${24 + i * gap}" y="${h - 16}" font-size="18" fill="#f3f4f6">${v}</text>`;
        })
        .join(''),
  );

const proposal = (shape: string, fill: string): string => svg(400, 300, `<rect width="400" height="300" fill="${fill}"/>${shape}`);
const logo = svg(320, 200, '<circle cx="90" cy="100" r="56" fill="#111111"/><text x="170" y="116" font-size="48" fill="#111111">Acme</text>');
const strip = svg(1000, 100, '<rect width="1000" height="100" fill="#0b3b46"/>' + Array.from({ length: 10 }, (_, i) => `<circle cx="${50 + i * 100}" cy="50" r="18" fill="#9fe7d8"/><text x="${38 + i * 100}" y="88" font-size="16" fill="#ffffff">week ${i + 1}</text>`).join(''));

interface Made {
  path: string;
  name: string;
  alt: string;
  src?: string;
  view?: Partial<PictureView>;
}

const md = (p: Made): string => `![${p.alt}](${p.path} "${p.name}")`;
/** The list the main process would give for the references of one answer, all standing alone unless a view says otherwise. */
const views = (made: Made[]): PictureView[] => {
  const blocks = made.filter((p) => p.view?.block !== false).length;
  let number = 0;
  return made.map((p, i) => ({
    n: i + 1,
    number: p.view?.block !== false && blocks > 1 ? ++number : null,
    src: p.path,
    alt: p.alt,
    title: p.name,
    name: p.name,
    block: true,
    status: 'ready',
    width: 400,
    height: 300,
    scalable: true,
    backing: null,
    hasFile: true,
    ...p.view,
  }));
};

const orders: Made = { path: 'pictures/orders.svg', name: 'Orders by month', alt: 'Monthly orders, from 120 in July to 310 in December', src: bars(640, 400, 'Orders by month', [120, 150, 180, 220, 260, 310], '#5eead4'), view: { width: 640, height: 400 } };
const three: Made[] = [
  { path: 'design/a.svg', name: 'Open circle', alt: 'An open ring on deep blue', src: proposal('<circle cx="200" cy="150" r="80" fill="none" stroke="#fde68a" stroke-width="28" stroke-dasharray="400 110"/>', '#1e3a8a') },
  { path: 'design/b.svg', name: 'Stacked blocks', alt: 'Three blocks stacked on green', src: proposal('<rect x="120" y="180" width="160" height="50" fill="#ecfccb"/><rect x="145" y="120" width="110" height="50" fill="#bef264"/><rect x="170" y="60" width="60" height="50" fill="#84cc16"/>', '#14532d') },
  { path: 'design/c.svg', name: 'One line', alt: 'A single rising line on plum', src: proposal('<path d="M60 230 L140 180 L220 200 L340 70" fill="none" stroke="#fbcfe8" stroke-width="18"/>', '#581c87') },
];
const wide: Made = { path: 'pictures/plan.svg', name: 'Ten week plan', alt: 'A timeline of ten weekly milestones', src: strip, view: { width: 1000, height: 100 } };
const dark: Made = { path: 'design/logo.svg', name: 'Logo, dark', alt: 'The word Acme in black with a black dot, no background', src: logo, view: { width: 320, height: 200, backing: 'light' } };
const bad = (problem: PictureView['problem'], name: string, patch: Partial<PictureView> = {}): Made => ({ path: `pictures/${problem}.svg`, name, alt: `The ${name.toLowerCase()} drawing`, view: { status: 'problem', problem, hasFile: false, width: undefined, height: undefined, ...patch } });
const problems: Made[] = [
  bad('missing', 'Sign-ups'),
  bad('unreadable', 'Funnel', { hasFile: true }),
  bad('tooBig', 'Poster', { hasFile: true }),
  bad('type', 'Animation', { hasFile: true }),
  bad('outside', 'Old export'),
  bad('copyGone', 'Last year'),
];

const at = (id: string, kind: ThreadEntry['kind'], text: string, pictures = false): ThreadEntry => ({ id, kind, author: kind === 'user' ? 'You' : 'Ada', text, time: '2026-01-05T10:00:00Z', ...(pictures ? { pictures: true as const } : {}) });

export function pictureScenes(h: TimelineHelpers): Scene[] {
  const answers = new Map<string, Made[]>();
  const answer = (id: string, made: Made[], text: string): ThreadEntry => {
    answers.set(id, made);
    return at(id, 'assistant', text, true);
  };
  const state = (entries: ThreadEntry[], patch: Partial<SceneState> = {}, thread: Partial<SceneState['threads'][string]> = {}): SceneState => {
    const used = entries.filter((e) => e.pictures).map((e) => e.id).concat(thread.streaming ? ['live'] : []);
    return h.base(h.cosThread({ entries, ...thread }), {
      settings: { ...h.settings },
      pictures: Object.fromEntries(used.map((id) => [`cos|${id}`, views(answers.get(id) ?? [])])),
      pictureData: Object.fromEntries(used.flatMap((id) => (answers.get(id) ?? []).flatMap((p, i) => (p.src ? [[`${id}|${i + 1}`, p.src]] : [])))),
      ...patch,
    });
  };
  const scene = (name: string, s: SceneState, steps: Step[] = [], extra: Partial<Scene> = {}): Scene => ({ name, state: s, steps: [{ waitFor: '.ds-picture' }, { wait: 700 }, ...steps], ...extra });
  const question = at('q', 'user', 'How are we doing? Show me.');

  const one = answer('one', [orders], `Orders more than doubled since July.\n\n${md(orders)}\n\nDecember is the best month so far.`);
  const proposals = answer(
    'three',
    [...three, { ...orders, view: { ...orders.view, block: false } }],
    `Three directions for the mark:\n\n${three.map(md).join('\n')}\n\nThe numbers behind them are in ${md(orders)}, if you want them.`,
  );
  const shapes = answer('shapes', [wide, dark], `The plan:\n\n${md(wide)}\n\nAnd the logo with no background:\n\n${md(dark)}`);
  const broken = answer('broken', problems, `Here is everything:\n\n${problems.map(md).join('\n')}`);
  answers.set('live', [{ ...orders, view: { status: 'making', width: undefined, height: undefined, hasFile: false } }]);
  const live = { busy: true, streaming: `I am drawing the chart now.\n\n${md(orders)}\n\nMore in a mome` };

  const firstTile = 'button.ds-picture__stage';
  const tall = (px: number): Partial<Scene> => ({ height: px });
  // Criterion: a picture that arrives above the reading line does not move it; at the end of the chat, the end stays.
  const filler = (n: number) => Array.from({ length: n }, (_, i) => `Paragraph ${i + 1}. We keep the plan and look at the numbers again next week.`).join('\n\n');
  const growing = answer('grow', [{ ...orders, view: { ...orders.view, status: 'making' } }], `The chart:\n\n${md(orders)}\n\n${filler(30)}`);
  const growState = state([question, growing], { picturesLater: { 'cos|grow': views([orders]) } });
  const measure = (as: string): Step => ({
    measure: {
      as,
      script: `(() => { const b = document.querySelector('.thread-body'); const p = [...b.querySelectorAll('.ds-markdown p')].find((e) => e.textContent.startsWith('Paragraph 3.')); return { paragraphTop: p.getBoundingClientRect().top, fromEnd: b.scrollHeight - b.scrollTop - b.clientHeight, height: b.scrollHeight, pictures: b.querySelectorAll('.ds-picture__image').length }; })()`,
    },
  });
  const arrives: Step = { emit: { type: 'pictures-changed', orgId: h.org, threadId: 'cos', entryId: 'grow' } };
  const scrollTo: Step = { measure: { as: 'scrolled', script: `(() => { const b = document.querySelector('.thread-body'); b.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true })); const p = [...b.querySelectorAll('.ds-markdown p')].find((e) => e.textContent.startsWith('Paragraph 3.')); b.scrollTop += p.getBoundingClientRect().top - b.getBoundingClientRect().top - 8; return b.scrollTop; })()` } };

  return [
    scene('pictures-one', state([question, one])),
    scene('pictures-three', state([question, proposals])),
    scene('pictures-shapes', state([question, shapes]), [], tall(900)),
    scene('pictures-problems', state([question, broken]), [], tall(900)),
    scene('pictures-making', state([question], {}, live)),
    scene('pictures-hover', state([question, one]), [{ focus: { selector: firstTile } }]),
    scene('pictures-menu', state([question, broken]), [{ click: { selector: '.ds-picture__more' } }, { waitFor: '.ds-menu__item' }], tall(900)),
    scene('pictures-full', state([question, proposals]), [{ click: { selector: firstTile, index: 1 } }, { waitFor: '.ds-lightbox' }], tall(640)),
    scene('pictures-full-dark', state([question, shapes]), [{ click: { selector: firstTile, index: 1 } }, { waitFor: '.ds-lightbox' }], tall(640)),
    scene('pictures-full-wide', state([question, shapes]), [{ click: { selector: firstTile } }, { waitFor: '.ds-lightbox' }, { wait: 300 }, { click: { selector: 'button[aria-label="Zoom in"]' } }], tall(640)),
    scene('pictures-scroll-up', growState, [{ wait: 300 }, scrollTo, { wait: 400 }, measure('before'), arrives, { wait: 900 }, measure('after')]),
    scene('pictures-scroll-end', growState, [{ wait: 300 }, measure('before'), arrives, { wait: 900 }, measure('after')]),
  ];
}
