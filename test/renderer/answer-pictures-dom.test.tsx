// @vitest-environment jsdom
// The pictures of agents' answers in the chat (#272): matching by reference across the parts of an answer, the states and their actions,
// the handover from the live text to its entry, full screen, and that no path ever goes to the main process.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThreadView } from '../../src/renderer/ThreadView';
import { Toasts } from '../../src/renderer/Toasts';
import { draftText } from '../../src/renderer/draft-text';
import { resetPictures } from '../../src/renderer/picture-store';
import { pictureRefs } from '../../src/shared/pictures';
import { t } from '../../src/shared/strings';
import type { AppEvent, PictureProblem, PictureView, ThreadEntry, ThreadInfo } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TILE = 'data:image/png;base64,dGlsZQ==';
const FULL = 'data:image/png;base64,ZnVsbA==';

let host: HTMLDivElement;
let root: Root;
let lists: Record<string, PictureView[]>;
let listeners: Array<(e: AppEvent) => void>;
let calls: unknown[][];
const toasts: Array<{ text: string; action?: { label: string; run(): void } }> = [];
let save: { status: string; name?: string; token?: string };

/** What the main process lists for the references of a text; `patch` by reference number. */
function listOf(text: string, patch: Record<number, Partial<PictureView>> = {}): PictureView[] {
  return pictureRefs(text).map((r) => ({ ...r, status: 'ready', width: 400, height: 300, scalable: true, backing: null, hasFile: true, ...patch[r.n] }));
}

beforeEach(() => {
  // jsdom has no layout: the chat only needs to be able to ask for a scroll.
  Element.prototype.scrollTo = () => undefined;
  resetPictures();
  draftText.delete('o1|tab:1');
  lists = {};
  withRegion = false;
  listeners = [];
  calls = [];
  toasts.length = 0;
  save = { status: 'saved', name: 'chart.svg', token: 'tok' };
  const answer: Record<string, (...a: unknown[]) => unknown> = {
    getPictures: (_o, _t, id) => lists[id as string] ?? [],
    getPicture: (_o, _t, _id, _n, variant) => (variant === 'full' ? FULL : TILE),
    saveAnswerPicture: () => save,
    revealPicture: () => true,
    revealSaved: () => true,
  };
  window.coa = new Proxy({} as typeof window.coa, {
    get: (_target, name: string) => {
      if (name === 'onEvent') return (l: (e: AppEvent) => void) => (listeners.push(l), () => undefined);
      return (...args: unknown[]) => {
        calls.push([name, ...args]);
        return Promise.resolve(answer[name]?.(...args) ?? null);
      };
    },
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

const entry = (id: string, text: string, patch: Partial<ThreadEntry> = {}): ThreadEntry => ({ id, kind: 'assistant', author: 'Max', text, time: '2026-01-05T10:00:00Z', pictures: true, ...patch });

/** When set, the chat's notices are drawn by the app's own toast region, beside it as in the app. */
let withRegion = false;

async function show(entries: ThreadEntry[], patch: Partial<ThreadInfo> = {}, tabStatus: 'open' | 'handing-over' = 'open') {
  const thread = { entries, streaming: '', busy: false, speaker: 'Max', title: 'Max', ...patch } as unknown as ThreadInfo;
  await act(async () =>
    root.render(
      <>
        <ThreadView
          orgId="o1" threadId="tab:1" title="Max" thread={thread} speakerFallback="Max" isCos={false} cosName="Ada" tabStatus={tabStatus} persona="Max"
          permissions={[]} reply={null} focusNonce={0} onClearReply={() => undefined} onRestoreReply={() => undefined}
          pendingWork={false} onHandOver={() => undefined} onOpenSettings={() => undefined} onSetSettings={() => undefined} onToast={(toast) => toasts.push(toast)}
        />
        {withRegion && (
          <Toasts
            notices={toasts.map((x, i) => ({ id: i + 1, orgId: null, text: x.text, ...(x.action ? { action: { kind: 'run' as const, ...x.action } } : {}) }))}
            onDone={() => undefined}
            onAction={(n) => (n.action?.kind === 'run' ? n.action.run() : undefined)}
          />
        )}
      </>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}

const tiles = () => [...document.querySelectorAll<HTMLElement>('.ds-picture')];
const names = () => [...document.querySelectorAll('.ds-picture__name')].map((e) => e.textContent);
const body = () => [...document.querySelectorAll('.ds-markdown')].map((e) => e.textContent).join('\n');
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.getAttribute('aria-label') === label || b.textContent === label)!;
const press = async (el: HTMLElement) => act(async () => el.click());
const stage = (i: number) => tiles()[i].querySelector<HTMLButtonElement>('button.ds-picture__stage')!;
const emit = async (entryId: string) => {
  await act(async () => listeners.forEach((l) => l({ type: 'pictures-changed', orgId: 'o1', threadId: 'tab:1', entryId })));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
};
const ref = (file: string, alt = 'A chart', name = '') => `![${alt}](pictures/${file}${name ? ` "${name}"` : ''})`;
const noPathAsImage = () => {
  for (const img of document.querySelectorAll('img')) expect(img.getAttribute('src') ?? '').toMatch(/^data:image\/png;/);
};

async function one(text: string, patch: Record<number, Partial<PictureView>> = {}) {
  lists.a1 = listOf(text, patch);
  await show([entry('a1', text)]);
}

describe('pictures in an answer', () => {
  it('shows a picture where the answer names it, with no number and no part of the reference', async () => {
    await one(`Before.\n\n${ref('orders.svg', 'Orders up', 'Orders by month')}\n\nAfter.`);
    expect(names()).toEqual(['Orders by month']);
    expect(stage(0).getAttribute('aria-label')).toBe(t('images.open', { name: 'Orders by month' }));
    expect(document.getElementById(stage(0).getAttribute('aria-describedby')!)!.textContent).toBe('Orders up');
    expect(tiles()[0].querySelector('img')!.getAttribute('alt')).toBe('');
    expect(body()).not.toMatch(/!\[|\]\(|pictures\//);
    noPathAsImage();
  });

  it('numbers two groups through, and a link in a sentence opens the picture', async () => {
    await one(`${ref('a.png')}\n${ref('b.png')}\n\nBoth, then ${ref('c.png', 'Third')} inline and more:\n\n${ref('d.png')}`);
    expect(names()).toEqual(['1. A', '2. B', '3. D']);
    expect([...document.querySelectorAll('[role="list"]')].map((e) => e.getAttribute('aria-label'))).toContain(t('pictures.group', { n: 2 }));
    await press(button('C'));
    expect(document.querySelector('[role="dialog"]')!.getAttribute('aria-label')).toBe(t('pictures.dialog', { name: 'C', n: 4, total: 4 }));
  });

  it('leaves code, and names the picture in a table or a heading', async () => {
    await one(`# Plan ${ref('h.png')}\n\n| a |\n|---|\n| ${ref('t.png')} |\n\n\`\`\`\n${ref('code.png')}\n\`\`\``);
    expect(tiles()).toHaveLength(0);
    expect(document.querySelector('pre')!.textContent).toContain('![A chart](pictures/code.png)');
    expect(document.querySelector('h1')!.textContent).toBe('Plan H');
    expect(document.querySelector('td')!.textContent).toBe('T');
    expect(document.querySelectorAll('img')).toHaveLength(0);
  });

  it('shows six, then the rest on request, with the focus on the first new one', async () => {
    await one(Array.from({ length: 8 }, (_, i) => ref(`p${i}.png`)).join('\n'));
    expect(tiles()).toHaveLength(6);
    await press(button('Show 2 more'));
    expect(tiles()).toHaveLength(8);
    expect(document.activeElement).toBe(stage(6));
  });

  it('keeps one numbering and one limit across the quoted parts of an answer', async () => {
    const first = Array.from({ length: 7 }, (_, i) => ref(`a${i}.png`)).join('\n');
    const second = Array.from({ length: 7 }, (_, i) => ref(`b${i}.png`, `B ${i}`)).join('\n');
    const text = `[one](coa:quote/1) First.\n\n${first}\n\n[two](coa:quote/2) Second.\n\n${second}`;
    lists.a1 = listOf(text);
    await show([entry('a1', text)]);
    for (const more of [...document.querySelectorAll<HTMLButtonElement>('.ds-picture-group__show-more')]) await press(more);
    expect(names()).toEqual(['1. A0', '2. A1', '3. A2', '4. A3', '5. A4', '6. A5', '7. A6', '8. B0', '9. B1', '10. B2', '11. B3', '12. B4']);
    // Over the limit: the description as text.
    expect(body()).toContain('B 6');
  });

  it('draws nothing of it in a person’s message or in an answer without the flag, and never loads an https address', async () => {
    await show([entry('u1', ref('u.png'), { kind: 'user', author: 'You' }), entry('old', ref('old.png'), { pictures: undefined }), entry('web', '![A web one](https://example.com/x.png)')]);
    expect(tiles()).toHaveLength(0);
    expect(document.querySelectorAll('img')).toHaveLength(0);
    expect(document.querySelector('a')!.textContent).toBe('A web one');
    expect(calls.filter((c) => c[0] === 'getPicture')).toHaveLength(0);
  });
});

describe('the states of a picture', () => {
  const states: Array<[PictureProblem, string, string | null, string | null, boolean]> = [
    ['missing', 'pictures.missing', 'pictures.ask', 'pictures.askText', false],
    ['unreadable', 'pictures.unreadable', 'pictures.ask', 'pictures.askText', true],
    ['tooBig', 'pictures.tooBig', 'pictures.askSmaller', 'pictures.askSmallerText', true],
    ['type', 'pictures.type', null, null, true],
    ['outside', 'pictures.outside', 'pictures.ask', 'pictures.askInsideText', false],
    ['copyGone', 'images.notAvailable', null, null, false],
  ];
  it.each(states)('%s: its text and only its actions; Ask adds to the composer and does not send', async (problem, text, label, sentence, more) => {
    draftText.set('o1|tab:1', 'Keep this');
    await one(ref('orders.svg'), { 1: { status: 'problem', problem } });
    const tile = tiles()[0];
    expect(tile.querySelector('.ds-picture__problem')!.textContent).toBe(t(text));
    const inside = [...tile.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent);
    const asks = label ? [t(label, { agent: 'Max' })] : [];
    expect(inside).toEqual([...asks, ...(more ? [t('pictures.more', { name: 'Orders' })] : [])]);
    if (!label) return;
    await press(button(asks[0]));
    await act(async () => new Promise((r) => requestAnimationFrame(() => r(undefined))));
    expect(draftText.get('o1|tab:1')).toBe(`Keep this\n${t(sentence!, { name: 'Orders' })}`);
    expect(document.activeElement).toBe(document.querySelector('textarea'));
    expect(calls.some((c) => c[0] === 'send')).toBe(false);
  });

  it('has no Ask where nothing can be written', async () => {
    lists.a1 = listOf(ref('x.png'), { 1: { status: 'problem', problem: 'missing' } });
    await show([entry('a1', ref('x.png'))], {}, 'handing-over');
    expect(tiles()[0].querySelectorAll('button')).toHaveLength(0);
  });

  it('a tile still loading keeps the room of the backing', async () => {
    const answer = window.coa;
    window.coa = new Proxy(answer, { get: (c, n: string) => (n === 'getPicture' ? () => new Promise(() => undefined) : c[n as keyof typeof c]) });
    await one(ref('logo.svg'), { 1: { backing: 'light' } });
    expect([...tiles()[0].classList]).toEqual(expect.arrayContaining(['ds-picture--loading', 'ds-picture--backed']));
  });

  it('a picture being made has its name and no action', async () => {
    await one(ref('x.png'), { 1: { status: 'making' } });
    expect(tiles()[0].textContent).toContain(t('pictures.making'));
    expect(tiles()[0].querySelectorAll('button')).toHaveLength(0);
  });

  it('a copy that cannot be read is not available', async () => {
    const answer = window.coa;
    window.coa = new Proxy(answer, { get: (c, n: string) => (n === 'getPicture' ? () => Promise.reject(new Error('no')) : c[n as keyof typeof c]) });
    await one(ref('x.png'));
    expect(tiles()[0].textContent).toContain(t('images.notAvailable'));
  });

  it('is read again on pictures-changed', async () => {
    await one(ref('x.png'), { 1: { status: 'making' } });
    lists.a1 = listOf(ref('x.png'));
    await emit('a1');
    expect(stage(0).querySelector('img')!.getAttribute('src')).toBe(TILE);
  });
});

describe('the menu and the full screen', () => {
  const open = async () => {
    const more = button(t('pictures.more', { name: 'Orders' }));
    await act(async () => more.focus());
    await press(more);
  };
  const item = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent!.startsWith(label))!;

  it('saves a copy, then offers to show it', async () => {
    await one(ref('orders.svg'));
    await open();
    await press(item(t('pictures.save')));
    expect(toasts[0].text).toBe(t('pictures.saved', { file: 'chart.svg' }));
    toasts[0].action!.run();
    expect(calls).toContainEqual(['revealSaved', 'tok']);
    save = { status: 'failed' };
    await open();
    await press(item(t('pictures.save')));
    expect(toasts[1]).toEqual({ text: t('pictures.saveFailed') });
  });

  it('the Saved notice can be pressed over the full screen, which stays open', async () => {
    withRegion = true;
    await one(ref('orders.svg'));
    await press(stage(0));
    await press(button(t('pictures.save')));
    // The app draws the notice the chat asked for.
    await show([entry('a1', ref('orders.svg'))]);
    const inFinder = [...document.querySelectorAll<HTMLButtonElement>('.ds-toast button')].find((b) => b.textContent === t('skills.reveal.mac'))!;
    // Outside what the full screen makes inert.
    expect(inFinder.closest('[inert]')).toBeNull();
    await act(async () => void inFinder.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
    await press(inFinder);
    expect(calls).toContainEqual(['revealSaved', 'tok']);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('turns Show in Finder off, with the reason, when the file is gone', async () => {
    await one(ref('orders.svg'), { 1: { hasFile: false } });
    await open();
    const reveal = item(t('skills.reveal.mac'));
    expect(reveal.getAttribute('aria-disabled')).toBe('true');
    expect(reveal.textContent).toContain(t('pictures.fileGone'));
  });

  it('opens with name, description, counter and actions; Escape closes and the focus returns', async () => {
    await one(`${ref('a.png', 'First')}\n${ref('b.png', 'Second')}`);
    stage(1).focus();
    await press(stage(1));
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-label')).toBe(t('pictures.dialog', { name: '2. B', n: 2, total: 2 }));
    expect(dialog.textContent).toContain('Second');
    expect(dialog.textContent).toContain(t('images.lightbox.counter', { n: 2, total: 2 }));
    for (const label of [t('pictures.zoomIn'), t('pictures.save'), t('skills.reveal.mac'), t('images.lightbox.close')]) expect(button(label), label).toBeTruthy();
    expect(dialog.querySelector('img')!.getAttribute('src')).toBe(FULL);
    await act(async () => void dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(dialog.getAttribute('aria-label')).toBe(t('pictures.dialog', { name: '1. A', n: 1, total: 2 }));
    await act(async () => void dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await act(async () => new Promise((r) => setTimeout(r, 400)));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(stage(1));
  });

  it('never sends a path to the main process', async () => {
    await one(ref('orders.svg'));
    await open();
    await press(item(t('pictures.save')));
    await open();
    await press(item(t('skills.reveal.mac')));
    await press(stage(0));
    expect(calls.map((c) => c[0])).toEqual(expect.arrayContaining(['getPictures', 'getPicture', 'saveAnswerPicture', 'revealPicture']));
    expect(JSON.stringify(calls.filter((c) => /picture|saved/i.test(String(c[0]))))).not.toMatch(/orders|pictures\//);
  });
});

describe('while the answer arrives', () => {
  const text = `Look.\n\n${ref('orders.svg', 'Orders up', 'Orders')}\n\nDone.`;

  it('shows nothing of a half-written reference, at any character', async () => {
    lists.live = listOf(text);
    for (let i = 1; i <= text.length; i++) {
      await show([], { streaming: text.slice(0, i), busy: true });
      const shown = document.querySelector('.live-row')!.textContent!;
      expect(shown, text.slice(0, i)).not.toMatch(/!\[|\]\(|pictures\/|Orders up"/);
    }
    expect(names()).toEqual(['Orders']);
  });

  it('hands what it loaded to the entry, so nothing is loaded twice or goes away', async () => {
    lists.live = listOf(text);
    await show([], { streaming: text, busy: true });
    await emit('live');
    expect(stage(0).querySelector('img')!.getAttribute('src')).toBe(TILE);
    const loads = () => calls.filter((c) => c[0] === 'getPicture' && c[5] === 'tile').length;
    expect(loads()).toBe(1);
    lists.a9 = listOf(text);
    await show([entry('a9', text)]);
    expect(stage(0).querySelector('img')!.getAttribute('src')).toBe(TILE);
    expect(loads()).toBe(1);
  });
});
