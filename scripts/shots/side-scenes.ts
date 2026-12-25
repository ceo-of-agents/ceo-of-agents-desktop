// Scenes of the resizable side panel (the `side-*` shots): its widths, its handle, and the reading position of a long chat
// while the width changes, sampled frame by frame with real mouse and key input. All data is made up.
import type { ScheduledProblem, ScheduledProblemKind, ScheduledViewData } from '../../src/shared/scheduled';
import type { AppEvent, ThreadEntry, WaitingEntry } from '../../src/shared/types';
import type { Scene, SceneState, Step } from './scenes';
import type { TimelineHelpers } from './timeline-scenes';
import { TIMELINE_NOW, timelineSample } from './timeline-data';

const HANDLE = '[role="separator"][aria-controls="side-panel"]';
const SENTENCES = [
  'The welcome screen is ready for review and the copy is in the shared folder.',
  'Two of the five testers asked for search before anything else, so it moves up in the plan.',
  'We keep the flat monthly price and look at it again after the first four weeks of the beta.',
  'Nothing here blocks the release, but the export still needs one more pass on long documents.',
  'I would rather ship the smaller version on Monday than the complete one two weeks later.',
];
const paragraph = (i: number, n: number) => Array.from({ length: n }, (_, k) => SENTENCES[(i + k) % SENTENCES.length]).join(' ');

/** The timeline sample with replies long enough to wrap at every width of the chat. */
function longChat(): { entries: ThreadEntry[]; chapters: SceneState['chapters'] } {
  const sample = timelineSample('en');
  const entries = sample.entries.map((e, i) => (e.kind === 'assistant' ? { ...e, text: `${e.text}\n\n${paragraph(i, 2 + (i % 4))}` } : { ...e, text: `${e.text} ${paragraph(i, i % 3)}` }));
  return { entries, chapters: sample.chapters };
}

/** Records, after every frame's layout and before its paint, where the line at the top of the chat went. */
const RECORD = `(() => {
  const box = document.querySelector('.thread-body');
  const side = document.querySelector('.ds-app-shell__side');
  const rec = (window.__side = { stop: false, rows: [] });
  const top = () => box.getBoundingClientRect().top + box.clientTop;
  const charRect = (node, from, to) => { const r = document.createRange(); r.setStart(node, from); r.setEnd(node, to); return r.getBoundingClientRect(); };
  const pick = (edge) => {
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      const all = charRect(node, 0, node.length);
      if (all.height <= 1 || all.bottom <= edge) continue;
      let low = 1, high = node.length;
      while (low < high) { const mid = (low + high) >> 1; if (charRect(node, 0, mid).bottom > edge) high = mid; else low = mid + 1; }
      return { node, at: low - 1 };
    }
    return null;
  };
  const offsetOf = (m) => charRect(m.node, m.at, m.at + 1).top - top();
  const reading = () => { const line = document.querySelector('.thread-topic'); return line ? Math.max(top(), line.getBoundingClientRect().bottom) : top(); };
  let mark = null;
  let first = null;
  let prevAt = null;
  const sample = () => {
    const row = { t: Math.round(performance.now()) };
    row.visible = mark ? (mark.node.isConnected ? +(offsetOf(mark) - mark.off).toFixed(2) : 'lost') : 0;
    const next = pick(reading());
    // Where the first line sits under the edge, whatever words the rewrap put in it.
    const at = next ? offsetOf(next) - (reading() - top()) : null;
    row.line = at !== null && prevAt !== null ? +(at - prevAt).toFixed(2) : 0;
    prevAt = at;
    row.moved = row.visible && mark.node.isConnected ? +(charRect(mark.node, mark.at, mark.at + 1).left - mark.left).toFixed(0) : 0;
    mark = next && { ...next, off: offsetOf(next), left: charRect(next.node, next.at, next.at + 1).left };
    first = first || (next && { ...mark });
    row.held = first ? (first.node.isConnected ? +(offsetOf(first) - first.off).toFixed(2) : 'lost') : null;
    row.topic = !!document.querySelector('.thread-topic');
    row.panel = Math.round(side.getBoundingClientRect().width * 10) / 10;
    row.chat = box.clientWidth;
    row.gap = +(box.scrollHeight - box.scrollTop - box.clientHeight).toFixed(2);
    row.compact = !!document.querySelector('.ds-app-shell__centre[data-compact]');
    row.timeline = (document.querySelector('.ds-app-shell__timeline .tl-dock') || { dataset: {} }).dataset.mode || null;
    row.cards = side.querySelectorAll('.ds-waiting-card').length;
    row.motion = side.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').map((a) => (a.animationName || a.transitionProperty || 'script') + ' on ' + (a.effect.target.className || a.effect.target.tagName));
    row.dragging = !!document.querySelector('.ds-resize-shield');
    rec.rows.push(row);
  };
  const tick = () => {
    if (rec.stop) return;
    // Made now, so it runs after every observer of the app in this frame.
    const last = new ResizeObserver(() => { last.disconnect(); sample(); });
    last.observe(box);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return box.querySelectorAll('.vrow').length;
})()`;
const REPORT = `(() => {
  const rec = window.__side; rec.stop = true;
  const rows = rec.rows;
  const worst = (k) => rows.slice(1).reduce((w, r) => (typeof r[k] === 'number' ? Math.max(w, Math.abs(r[k])) : w), 0);
  const lost = (k) => rows.filter((r) => r[k] === 'lost').length;
  const span = (k) => [Math.min(...rows.map((r) => r[k])), Math.max(...rows.map((r) => r[k]))];
  return { frames: rows.length, widthFrames: rows.filter((r, i) => i && r.chat !== rows[i - 1].chat).length, worstHeld: worst('held'), worstVisible: worst('visible'), worstLine: worst('line'), visibleFrames: rows.filter((r) => Math.abs(r.visible) > 1).length, wrappedAway: rows.filter((r) => Math.abs(r.visible) > 1 && Math.abs(r.moved) > 1).length, worstGap: Math.max(...rows.map((r) => r.gap)), lostHeld: lost('held'), lostVisible: lost('visible'), topic: [...new Set(rows.map((r) => r.topic))], panel: span('panel'), chat: span('chat'), gap: span('gap'), compact: [...new Set(rows.map((r) => r.compact))], timeline: [...new Set(rows.map((r) => r.timeline))], rows };
})()`;
const record: Step = { measure: { as: 'start', script: RECORD } };
const report: Step = { measure: { as: 'frames', script: REPORT } };
/** Scrolls to the middle of the chat, with the top edge inside a long paragraph, so lines above the edge can rewrap. */
const toMiddle: Step = { measure: { as: 'middle', script: `(async () => {
  const b = document.querySelector('.thread-body');
  b.scrollTop = Math.round(b.scrollHeight / 2);
  await new Promise((r) => setTimeout(r, 600));
  const edge = b.getBoundingClientRect().top;
  const p = [...b.querySelectorAll('.ds-chat-message p')].find((e) => e.getBoundingClientRect().top > edge && e.getBoundingClientRect().height > 100);
  b.scrollTop += p.getBoundingClientRect().top - edge + 76;
  return b.scrollTop;
})()` } };
/** What is under the pointer beside the edge line, and at the top of the handle. */
const HITS = `(() => {
  const h = document.querySelector('${HANDLE}').getBoundingClientRect();
  const box = document.querySelector('.thread-body');
  const b = box.getBoundingClientRect();
  const hit = (x, y) => { const e = document.elementFromPoint(x, y); return e ? (e.getAttribute('role') || e.className || e.tagName) : null; };
  const drag = document.querySelector('.window-drag').getBoundingClientRect();
  return { handle: [h.left, h.top, h.width, h.height], scrollbar: b.width - box.clientWidth, onScrollbar: hit(b.right - 2, b.top + b.height / 2), rightOfLine: hit(h.left + 2, b.top + b.height / 2), topOfHandle: hit(h.left + 2, h.top + 1), dragStripBottom: drag.bottom };
})()`;

export function sideScenes(h: TimelineHelpers): Scene[] {
  const chat = longChat();
  const state = (patch: Partial<SceneState> = {}, entries: ThreadEntry[] = chat.entries, thread = {}) => h.base(h.cosThread({ entries, ...thread }), { chapters: chat.chapters, settings: { ...h.settings }, ...patch });
  const scene = (name: string, s: SceneState, steps: Step[], extra: Partial<Scene> = {}): Scene => ({ name, state: s, steps, now: TIMELINE_NOW, width: 1280, height: 820, ...extra });
  const ready: Step[] = [{ waitFor: HANDLE }, { wait: 900 }];
  const width = (px: number): Partial<Scene> => ({ storage: { 'coa.sideWidth': String(px) } });
  const drag = (by: number, moves = 24, during?: Array<{ atMove: number; emit: AppEvent }>): Step => ({ drag: { selector: HANDLE, by, moves, during } });

  const full = state();
  const view = full.views[h.org];
  // The problem cards of scheduled tasks after one item of the org, with the section on: long names, an unbroken one, no name,
  // and every button a card can have.
  const problem = (taskId: string, kind: ScheduledProblemKind, patch: Partial<ScheduledProblem>): ScheduledProblem => ({ taskId, kind, key: `key-${taskId}`, owner: 'cos', ...patch });
  const problems: ScheduledProblem[] = [
    problem('a', 'failed', { name: 'Weekly summary of the decisions taken in the leadership channel, with the questions still open', runUrl: 'https://claude.ai/code/session_sample', action: 'pause' }),
    problem('b', 'paused', { name: 'Late payments', action: 'resume' }),
    problem('c', 'changed', { name: 'Check_of_the_reports_still_without_an_answer_from_the_operations_group' }),
    problem('d', 'switchedOn', { action: 'delete' }),
  ];
  const nothingRead: ScheduledViewData = { account: 'sam@example.com', own: [], others: null, readAt: null, reason: null, unreadable: 0, gone: [], late: [], otherOrgs: [], otherAccount: false, canAdd: true, recordUnread: false, canChange: true, unrecorded: { count: 0, busy: false } };
  const withProblems = state({ scheduled: { [h.org]: nothingRead } });
  withProblems.views = { [h.org]: { ...view, waiting: (view.waiting as WaitingEntry[]).slice(0, 1), scheduledProblems: problems } };
  const oneLess: AppEvent = { type: 'org-view', orgId: h.org, view: { ...view, waiting: (view.waiting as WaitingEntry[]).slice(1) } };
  const streaming = (n: number): AppEvent => ({ type: 'thread-delta', orgId: h.org, threadId: 'cos', text: ` ${paragraph(n, 1)}` });
  const busy = state({}, chat.entries, { busy: true, streaming: paragraph(0, 3), activity: { startedAt: new Date(TIMELINE_NOW).toISOString(), current: null, steps: [] } });
  const middle: Step[] = [...ready, toMiddle, { wait: 900 }, record, { wait: 200 }];
  const there = (moves = 30): Step[] => [drag(180, moves), { wait: 300 }, drag(-224, moves), { wait: 300 }, drag(120, 6), { wait: 500 }, report, { snap: 'after' }];

  return [
    scene('side-default-1280', state(), ready),
    scene('side-min-1280', state(), ready, width(256)),
    scene('side-max-1280', state(), ready, width(480)),
    scene('side-problems-min', withProblems, [{ waitFor: '.ds-waiting-problem' }, ...ready], { ...width(256), height: 1100 }),
    scene('side-problems-max', withProblems, [{ waitFor: '.ds-waiting-problem' }, ...ready], { ...width(480), height: 1100 }),
    scene('side-limit-960', state(), ready, { ...width(480), width: 960, height: 760 }),
    scene('side-docked-1440', state({ settings: { ...h.settings, timelineOpen: true } }), [{ waitFor: '.tl-dock[data-open="true"]' }, ...ready, { measure: { as: 'handle', script: `(() => { const e = document.querySelector('${HANDLE}'); return { min: e.getAttribute('aria-valuemin'), max: e.getAttribute('aria-valuemax'), now: e.getAttribute('aria-valuenow') }; })()` } }], { ...width(480), width: 1440, height: 900 }),
    scene('side-handle-hover', state(), [...ready, { hover: { selector: HANDLE } }, { wait: 1200 }]),
    scene('side-handle-focus', state(), [...ready, { focus: { selector: HANDLE } }, { wait: 400 }]),
    scene('side-toggle-tooltip', state(), [...ready, { hover: { selector: 'button[aria-controls="side-panel"]' } }, { wait: 1200 }]),
    scene('side-checks', state(), [...ready, { measure: { as: 'hits', script: HITS } }]),
    // A long virtual chat read in the middle, dragged both ways by the mouse, at a width that stays wide and one that crosses the compact gutter.
    scene('side-drag-middle-1100', state(), [...middle, ...there()], { width: 1100 }),
    scene('side-drag-middle-1180', state(), [...middle, ...there()], { width: 1180 }),
    scene('side-drag-middle-1280', state(), [...middle, ...there()]),
    scene('side-drag-short-1100', state({}, chat.entries.slice(-60)), [...middle, ...there()], { width: 1100 }),
    scene('side-drag-docked-1440', state({ settings: { ...h.settings, timelineOpen: true } }), [{ waitFor: '.tl-dock[data-open="true"]' }, ...middle, drag(200, 20), { wait: 300 }, drag(-200, 20), { wait: 500 }, report], { width: 1440, height: 900 }),
    // A department chat: no topic line, so reading starts at the top of the box.
    scene('side-drag-department-1100', state({ views: { [h.org]: view }, tabs: { [h.org]: [h.tab('t1', 'max', 'Max', 'Engineering')] }, threads: { [`${h.org}|cos`]: h.cosThread({ entries: chat.entries }), [`${h.org}|tab:t1`]: h.tabThread('t1', 'Max', 'Engineering', { entries: chat.entries }) } }), [{ click: { selector: '[role="tab"]', text: 'Max' } }, ...middle, ...there()], { width: 1100 }),
    // At the end of the chat, with an answer being written.
    scene('side-drag-end-1100', busy, [...ready, record, { wait: 200 }, drag(180, 30, [3, 9, 15, 21, 27].map((atMove) => ({ atMove, emit: streaming(atMove) }))), { wait: 300 }, drag(-224, 30, [3, 9, 15, 21, 27].map((atMove) => ({ atMove, emit: streaming(atMove) }))), { wait: 500 }, report, { snap: 'after' }], { width: 1100 }),
    // Double click (the glide), the keys and a window resize, read in the middle.
    scene('side-reset-middle', state(), [...middle, { doubleClick: { selector: HANDLE } }, { wait: 700 }, report], { ...width(480), width: 1100 }),
    scene('side-keys-middle', state(), [...ready, toMiddle, { wait: 900 }, { measure: { as: 'focused', script: `(() => { document.querySelector('${HANDLE}').focus(); return document.activeElement.getAttribute('role'); })()` } }, record, { wait: 200 }, { press: 'Left' }, { press: 'Left' }, { press: 'Left' }, { press: 'End' }, { wait: 300 }, { press: 'Home' }, { wait: 300 }, { press: 'Right' }, { press: 'Enter' }, { wait: 700 }, report], { width: 1100 }),
    scene('side-window-middle', state(), [...middle, { resize: 960 }, { wait: 700 }, { resize: 1440 }, { wait: 700 }, { resize: 1280 }, { wait: 700 }, report], width(480)),
    // A card stops waiting in the middle of a drag: it stays until the release.
    scene('side-drag-motion', full, [...ready, record, { wait: 200 }, drag(150, 40, [{ atMove: 8, emit: oneLess }]), { wait: 2500 }, report], {}),
  ];
}
