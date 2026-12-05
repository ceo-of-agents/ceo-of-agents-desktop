// @vitest-environment jsdom
// The ticks next to a sent message: logic of the kept state, and the rendered one or two ticks.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { Ticks } from '../../src/renderer/ThreadView';
import { nextTicks, tickLabel } from '../../src/renderer/thread-logic';
import { t } from '../../src/shared/strings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('nextTicks', () => {
  it('shows what Claude Code reports now', () => {
    expect(nextTicks(undefined, { a: 'queued' })).toEqual({ a: 'queued' });
    expect(nextTicks({ a: 'queued' }, { a: 'taken' })).toEqual({ a: 'taken' });
  });
  it('keeps a taken message taken after its answer (it is no longer reported)', () => {
    expect(nextTicks({ a: 'taken' }, {})).toEqual({ a: 'taken' });
    expect(nextTicks({ a: 'taken', b: 'queued' }, { b: 'queued' })).toEqual({ a: 'taken', b: 'queued' });
  });
  it('keeps a withdrawn message withdrawn', () => {
    expect(nextTicks({ a: 'withdrawn' }, {})).toEqual({ a: 'withdrawn' });
  });
  it('drops a message last seen queued that vanished (stopped or failed): no guess', () => {
    expect(nextTicks({ a: 'queued' }, undefined)).toEqual({});
  });
});

describe('Ticks', () => {
  const render = async (state: 'queued' | 'taken' | 'withdrawn') => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(<Ticks state={state} />));
    const out = { paths: host.querySelectorAll('path').length, label: host.querySelector('[role=img]')?.getAttribute('aria-label') };
    await act(async () => root.unmount());
    host.remove();
    return out;
  };
  it('one tick when queued, two when taken in, each with its words', async () => {
    expect(await render('queued')).toEqual({ paths: 1, label: t('thread.tick.queued') });
    expect(await render('taken')).toEqual({ paths: 2, label: t('thread.tick.taken') });
    expect(tickLabel('queued')).not.toBe(tickLabel('taken'));
  });
  it('a withdrawn message shows the word, no tick', async () => {
    expect(await render('withdrawn')).toEqual({ paths: 0, label: undefined });
    const host = document.createElement('div');
    const root = createRoot(host);
    await act(async () => root.render(<Ticks state="withdrawn" />));
    expect(host.textContent).toBe(t('thread.withdrawnMark'));
    await act(async () => root.unmount());
  });
});
