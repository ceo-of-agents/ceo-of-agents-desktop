// @vitest-environment jsdom
// Files dragged over a chat: the message box says where they go, or that they can't be attached right now.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThreadView } from '../../src/renderer/ThreadView';
import { t } from '../../src/shared/strings';
import type { CoaApi, TabStatus, ThreadInfo } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => undefined;
const pdf = () => new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' });

let done = noop;
afterEach(() => done());

/** Mounts a department chat and returns ways to drag a file over it. */
async function mount(tabStatus: TabStatus) {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  HTMLElement.prototype.scrollTo = noop;
  (window as unknown as { coa: Partial<CoaApi> }).coa = {};
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  // A thread of its own each time: the drafts are kept per chat.
  const orgId = `drop-${Math.random()}`;
  const thread = { entries: [], streaming: '', busy: false, speaker: 'Max', title: 'Max' } as unknown as ThreadInfo;
  await act(async () =>
    root.render(
      <ThreadView
        orgId={orgId} threadId="tab:t1" title="Max" thread={thread} speakerFallback="Max" isCos={false} cosName="Ada" tabStatus={tabStatus} persona="Max"
        permissions={[]} reply={null} focusNonce={0} onClearReply={noop} onRestoreReply={noop}
        pendingWork={false} onHandOver={noop} onOpenSettings={noop} onSetSettings={noop}
      />,
    ),
  );
  done = () => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    done = noop;
  };
  const drag = async (type: 'dragenter' | 'drop') => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files: [pdf()], dropEffect: 'none' } });
    await act(async () => void host.querySelector('textarea')!.dispatchEvent(event));
    // The files are read in the background.
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
  };
  const text = () => host.textContent ?? '';
  const attached = () => host.querySelectorAll(`button[aria-label="${t('composer.removeFile', { name: 'report.pdf' })}"]`).length;
  return { drag, text, attached };
}

describe('files dragged over a chat', () => {
  it('shows no label at rest', async () => {
    const chat = await mount('open');
    expect(chat.text()).not.toContain(t('composer.drop'));
    expect(chat.text()).not.toContain(t('composer.dropBlocked'));
  });

  it('says where to drop, then attaches', async () => {
    const chat = await mount('open');
    await chat.drag('dragenter');
    expect(chat.text()).toContain(t('composer.drop'));
    await chat.drag('drop');
    expect(chat.text()).not.toContain(t('composer.drop'));
    expect(chat.attached()).toBe(1);
  });

  it('says a chat handing over takes no files, and attaches none', async () => {
    const chat = await mount('handing-over');
    await chat.drag('dragenter');
    expect(chat.text()).toContain(t('composer.dropBlocked'));
    await chat.drag('drop');
    expect(chat.text()).not.toContain(t('composer.dropBlocked'));
    expect(chat.attached()).toBe(0);
  });
});
