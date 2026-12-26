// Scenes of the permission card (the `permission-*` shots): the request whole, step 2 of "Always allow", the edit form, the
// narrow sizes and hostile text. Each writes `<scene>-card.json`: what overflows, whether the buttons are in view, how many
// filled buttons a card has and how wide it is. All data is made up.
import type { AppEvent, ThreadEntry } from '../../src/shared/types';
import { permissionEvent } from './permission-request';
import type { Scene, Step } from './scenes';
import type { TimelineHelpers } from './timeline-scenes';

const ALWAYS = { selector: '.ds-permission-card button', text: 'Always allow' };
const EDIT = { selector: '.ds-permission-card__edit' };
const FIELD = '.ds-permission-card input:not([type="radio"])';

const MEASURE = `(() => {
  const body = document.querySelector('.thread-body').getBoundingClientRect();
  return [...document.querySelectorAll('.ds-permission-card')].map((card) => {
    const buttons = [...card.querySelectorAll('.ds-permission-card__buttons')].pop();
    const r = buttons && buttons.getBoundingClientRect();
    return {
      width: Math.round(card.getBoundingClientRect().width),
      thread: Math.round(body.width),
      sideways: [card, ...card.querySelectorAll('*')].filter((e) => e.clientWidth > 0 && !e.matches('.ds-visually-hidden, input') && e.scrollWidth > e.clientWidth + 1).map((e) => e.className || e.tagName),
      buttonsInView: !!r && r.top >= body.top && r.bottom <= body.bottom,
      filled: card.querySelectorAll('.ds-button--primary').length,
    };
  });
})()`;

/** Every text of the cards, code and fields apart, made 30% longer. */
const LONGER = `(() => {
  for (const card of document.querySelectorAll('.ds-permission-card')) {
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent.trim().length > 1 && !n.parentElement.closest('pre, code')) nodes.push(n);
    for (const n of nodes) n.textContent += ' ' + 'lorem ipsum dolor sit amet '.repeat(8).slice(0, Math.ceil(n.textContent.length * 0.3));
  }
  return true;
})()`;

const PARTS = 'git add docs/guide.md && git commit -m "Update the guide" && git push origin main';
const NOTES = [
  "cat > notes.md <<'EOF'", '# Weekly notes', '', '## Done this week', '- Wrote the first draft of the guide', '- Sorted the open questions by topic',
  '- Renamed two folders for clarity', '- Added a short glossary', '', '## Still open', '- Check the wording of the intro', '- Add one example to each section',
  ...Array.from({ length: 88 }, (_, i) => `- Note ${i + 1}`), 'EOF',
].join('\n');
const MAIL = { to: 'sam@example.com', subject: 'Weekly notes' };

export function permissionScenes(h: TimelineHelpers): Scene[] {
  const entries: ThreadEntry[] = [
    { id: 'p1', kind: 'user', author: 'You', text: 'Publish the new guide.', time: new Date().toISOString() } as unknown as ThreadEntry,
  ];
  const open: Step[] = [{ click: ALWAYS }, { wait: 500 }];
  const edit: Step[] = [...open, { click: EDIT }, { wait: 300 }];
  const scene = (name: string, events: AppEvent[], steps: Step[] = [], size: { width?: number; height?: number } = {}): Scene => ({
    name: `permission-${name}`,
    ...size,
    state: h.base(h.cosThread({ entries, busy: true })),
    events,
    steps: [{ waitFor: '.ds-permission-card' }, { wait: 500 }, ...steps, { wait: 300 }, { measure: { as: 'card', script: MEASURE } }],
  });
  const one = (name: string, tool: string, input: unknown, steps: Step[] = [], size: { width?: number; height?: number } = {}) =>
    scene(name, [permissionEvent(`req-${name}`, tool, input)], steps, size);
  const parts = (name: string, steps: Step[] = [], size: { width?: number; height?: number } = {}) => one(name, 'Bash', { command: PARTS }, steps, size);
  const workflow = (name: string, steps: Step[]) => one(name, 'Bash', { command: 'gh workflow run build.yml' }, steps);
  const longer: Step = { measure: { as: 'longer', script: LONGER } };
  const mail = (name: string, steps: Step[] = [], size: { width?: number; height?: number } = {}) => one(name, 'mcp__example-mail__send_message', MAIL, steps, size);
  const small = { width: 960, height: 600 };
  // The chat column at its floor (448): the window the app cannot make narrower, side panel open.
  const floor = { width: 800, height: 700 };

  return [
    parts('parts'),
    parts('step2', open),
    workflow('edit-invalid', [...edit, { type: { selector: FIELD, value: 'gh *' } }, { wait: 700 }]),
    workflow('edit-exact', [...edit, { click: { selector: '.ds-permission-card label', text: 'One exact command' } }, { wait: 700 }]),
    mail('connector', open),
    one('long', 'Bash', { command: NOTES }),
    one('long-path', 'Grep', { pattern: 'TODO', path: `/elsewhere/${'a-long-folder-name/'.repeat(60)}` }),
    one('search', 'Grep', { pattern: 'TODO', path: '/work/acme/docs' }),
    one('file', 'Edit', { file_path: '/work/acme/company/vision.md' }, open),
    one('site', 'WebFetch', { url: 'https://docs.example.com/guide/getting-started?lang=en' }, open),
    one('background', 'Bash', { command: 'npm run dev', run_in_background: true, dangerouslyDisableSandbox: true }),
    parts('step2-960', open, small),
    parts('step2-floor', open, floor),
    one('edit-floor', 'Bash', { command: 'gh workflow run build.yml' }, [...edit, { type: { selector: FIELD, value: 'gh $(x)' } }, { wait: 700 }], floor),
    parts('longer-960', [...open, longer], small),
    mail('longer-floor', [...open, longer], floor),
    one('artifact', 'Artifact', { action: 'publish', file_path: '/work/acme/report.html', title: 'Weekly report' }),
    one('task', 'RemoteTrigger', {
      action: 'create',
      body: { name: 'Weekly report', cron_expression: '0 8 * * 1', enabled: true, job_config: { ccr: { events: [{ data: { message: { role: 'user', content: 'Write the weekly report.' } } }] } } },
    }),
    one('hostile', 'Bash', { command: 'echo ok \u202e && <img src=x onerror=alert(1)> \u200b' }),
    one('hostile-name', 'mcp__{server}$&__<b>{path}</b>', { note: '<img src=x onerror=alert(1)> \u202e $& {tool}' }),
    // Two cards: opening step 2 of the upper one must leave its buttons in view.
    scene('two', [permissionEvent('req-two-a', 'Bash', { command: PARTS }), permissionEvent('req-two-b', 'mcp__example-mail__send_message', MAIL)], [
      { measure: { as: 'scroll', script: `(document.querySelector('.ds-permission-card button[aria-expanded]').scrollIntoView({ block: 'nearest' }), true)` } },
      { wait: 300 },
      ...open,
    ], small),
    scene('two-bottom', [permissionEvent('req-two-c', 'mcp__example-mail__send_message', MAIL), permissionEvent('req-two-d', 'Bash', { command: PARTS })], open),
  ];
}
