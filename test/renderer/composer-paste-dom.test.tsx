// @vitest-environment jsdom
// Paste in the message box. Ctrl/Cmd+V and Paste in the menu raise the same `paste` event: this is what the box does with it.
// jsdom inserts no text: a paste that is not prevented is the box's own.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThreadView } from '../../src/renderer/ThreadView';
import { t } from '../../src/shared/strings';
import type { CoaApi, ThreadInfo } from '../../src/shared/types';
import { imageBytes } from '../helpers-images';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => undefined;
const png = () => new File([new Uint8Array(imageBytes('image/png'))], 'shot.png', { type: 'image/png' });
const pdf = () => new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' });

let done = noop;
afterEach(() => done());

/** Mounts a chat and pastes into its box; true when the app took the paste over. */
async function paste(files: File[], text = '') {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  HTMLElement.prototype.scrollTo = noop;
  (window as unknown as { coa: Partial<CoaApi> }).coa = {};
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  // A thread of its own each time: the drafts are kept per chat.
  const orgId = `paste-${Math.random()}`;
  const thread = { entries: [], streaming: '', busy: false, speaker: 'Ada', title: 'Ada' } as unknown as ThreadInfo;
  await act(async () =>
    root.render(
      <ThreadView
        orgId={orgId} threadId="cos" title="Ada" thread={thread} speakerFallback="Ada" isCos cosName="Ada" tabStatus={null} persona=""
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
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { files, getData: () => text } });
  await act(async () => void host.querySelector('textarea')!.dispatchEvent(event));
  // The files are read in the background.
  await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
  return {
    taken: event.defaultPrevented,
    pictures: host.querySelectorAll(`button[aria-label="${t('composer.removeImage')}"]`).length,
    text: host.textContent ?? '',
  };
}

describe('paste in the message box', () => {
  it.each([
    ['short text', 'hello'],
    ['long text', 'x'.repeat(20_000)],
  ])('%s is left to the box', async (_name, text) => {
    expect(await paste([], text)).toMatchObject({ taken: false, pictures: 0 });
  });

  it('a picture is attached', async () => {
    expect(await paste([png()])).toMatchObject({ taken: true, pictures: 1 });
  });

  it('a file that is not a picture is not attached', async () => {
    const got = await paste([pdf()], 'report.pdf');
    expect(got).toMatchObject({ taken: false, pictures: 0 });
    expect(got.text).not.toContain('report.pdf');
  });

  it('a picture with text: the picture is attached and the text is not pasted', async () => {
    expect(await paste([png()], 'a caption')).toMatchObject({ taken: true, pictures: 1 });
  });
});
