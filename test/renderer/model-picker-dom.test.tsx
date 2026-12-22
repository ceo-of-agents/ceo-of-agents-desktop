// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatModelPicker } from '../../src/renderer/ChatModelPicker';
import type { ModelListState } from '../../src/shared/model-list';
import type { AppEvent, ThreadInfo } from '../../src/shared/types';
import { SAMPLE_MODELS } from './model-picker-sample';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Element.prototype.scrollIntoView ??= () => undefined;

const LIST: ModelListState = { models: SAMPLE_MODELS, loading: false, reason: null };
let listed: ModelListState;
let listener: ((e: AppEvent) => void) | null;
const coa = {
  getModels: vi.fn(() => Promise.resolve(listed)),
  retryModels: vi.fn(() => Promise.resolve<ModelListState>({ models: null, loading: true, reason: null })),
  onEvent: vi.fn((l: (e: AppEvent) => void) => {
    listener = l;
    return () => (listener = null);
  }),
  setThreadRun: vi.fn(() => Promise.resolve(null)),
};

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  listed = LIST;
  listener = null;
  vi.clearAllMocks();
  // A new object per test: the hook remembers the last list per bridge.
  (window as unknown as { coa: unknown }).coa = { ...coa };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

const thread = (patch: Partial<ThreadInfo> = {}): ThreadInfo =>
  ({ orgId: 'o', threadId: 'cos', model: 'opus', runChoice: { model: null, effort: null }, runDefaults: { model: 'opus', effort: 'high' }, ...patch }) as ThreadInfo;
const show = async (patch: Partial<ThreadInfo> = {}) => {
  await act(async () => root.render(<ChatModelPicker orgId="o" threadId="cos" thread={thread(patch)} disabled={false} />));
};
const trigger = () => document.querySelector<HTMLButtonElement>('.ds-model-picker__trigger')!;
const items = () => Array.from(document.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
const item = (text: string) => items().find((i) => i.textContent?.startsWith(text))!;
const click = (el: HTMLElement) => act(async () => el.click());
const key = (k: string) =>
  act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 30));
  });

describe('ChatModelPicker', () => {
  it('shows the reported name and the effort, and names itself', async () => {
    await show();
    expect(trigger().textContent).toBe('Opus 5.6 High');
    expect(trigger().getAttribute('aria-label')).toBe('Model and effort for this chat: Opus 5.6, High');
    expect(trigger().getAttribute('aria-haspopup')).toBe('menu');
  });

  it('opens with the keyboard on the checked model, moves, and Escape gives the focus back', async () => {
    await show();
    act(() => trigger().focus());
    await key('ArrowDown');
    expect(document.activeElement?.textContent).toContain('Opus 5.6');
    expect(document.activeElement?.getAttribute('aria-checked')).toBe('true');
    await key('ArrowDown');
    expect(document.activeElement?.textContent).toContain('Fable 5.2');
    await key('Escape');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger());
  });

  it('chooses a model; the default row stores null', async () => {
    await show();
    await click(trigger());
    await click(item('Sonnet 5.6'));
    expect(coa.setThreadRun).toHaveBeenLastCalledWith('o', 'cos', { model: 'sonnet' });
    await show({ model: 'sonnet', runChoice: { model: 'sonnet', effort: null } });
    await click(trigger());
    await click(item('Opus 5.6'));
    expect(coa.setThreadRun).toHaveBeenLastCalledWith('o', 'cos', { model: null });
  });

  it('chooses an effort; the default level stores null', async () => {
    await show();
    await click(trigger());
    await click(item('Effort'));
    await click(item('Low'));
    expect(coa.setThreadRun).toHaveBeenLastCalledWith('o', 'cos', { effort: 'low' });
    await show({ runChoice: { model: null, effort: 'low' } });
    await click(trigger());
    await click(item('Effort'));
    await click(item('High'));
    expect(coa.setThreadRun).toHaveBeenLastCalledWith('o', 'cos', { effort: null });
  });

  it('a model without effort has no Effort row', async () => {
    await show({ model: 'claude-haiku-4-5-20251001', runChoice: { model: 'claude-haiku-4-5-20251001', effort: null } });
    expect(trigger().textContent).toBe('Haiku 4.5');
    await click(trigger());
    expect(items().some((i) => i.textContent?.startsWith('Effort'))).toBe(false);
  });

  it('says it is loading, then shows the list the event brings', async () => {
    listed = { models: null, loading: true, reason: null };
    await show();
    await click(trigger());
    expect(document.body.textContent).toContain('Loading models…');
    await act(async () => listener!({ type: 'models', orgId: 'o', models: LIST }));
    expect(document.body.textContent).not.toContain('Loading models…');
    expect(item('Sonnet 5.6')).toBeTruthy();
  });

  it('says the list could not be read and tries again with the menu open', async () => {
    listed = { models: null, loading: false, reason: 'timeout' };
    await show();
    await click(trigger());
    expect(document.body.textContent).toContain('The model list could not be read. Each name uses its newest version.');
    await click(item('Try again'));
    expect(coa.retryModels).toHaveBeenCalledWith('o');
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expect(document.body.textContent).toContain('Loading models…');
  });

  it('keeps a model outside the list, checked and said', async () => {
    await show({ model: 'claude-opus-4-1', runChoice: { model: 'claude-opus-4-1', effort: null } });
    await click(trigger());
    expect(item('Opus 4.1').textContent).toContain('Not in the current list');
    expect(item('Opus 4.1').getAttribute('aria-checked')).toBe('true');
  });
});
