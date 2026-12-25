// @vitest-environment jsdom
// A sent message with an image and no text is the image alone: no empty bubble, and nothing on it that dismisses it. The same
// image waiting in the composer keeps its remove button.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { AttachmentList } from '@ceo-of-agents/design-system';
import { ComposerThumbItems } from '../../src/renderer/ComposerImages';
import { ThreadView } from '../../src/renderer/ThreadView';
import { t } from '../../src/shared/strings';
import type { CoaApi, ThreadInfo } from '../../src/shared/types';
import { attachment } from '../helpers-images';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => undefined;

const mount = async (node: React.ReactElement) => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  HTMLElement.prototype.scrollTo = noop;
  (window as unknown as { coa: Partial<CoaApi> }).coa = { getImage: () => Promise.resolve('data:image/png;base64,AAAA') };
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  return {
    host,
    done: () => {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    },
  };
};

describe('an image with no text', () => {
  it('sent: no empty bubble and no button that removes it', async () => {
    const entries = [{ id: 's1', kind: 'user', author: 'You', text: '', time: '2026-01-05T10:00:00Z', images: [{ id: 'img1', mediaType: 'image/png' }] }];
    const thread = { entries, streaming: '', busy: false, speaker: 'Ada', title: 'Ada' } as unknown as ThreadInfo;
    const { host, done } = await mount(
      <ThreadView
        orgId="o1" threadId="cos" title="Ada" thread={thread} speakerFallback="Ada" isCos cosName="Ada" tabStatus={null} persona=""
        permissions={[]} reply={null} focusNonce={0} onClearReply={noop} onRestoreReply={noop}
        pendingWork={false} onHandOver={noop} onOpenSettings={noop} onSetSettings={noop}
      />,
    );
    const message = host.querySelector('.ds-chat-message')!;
    expect(message.querySelector('.ds-image-attachment--message img')).not.toBeNull();
    // The image stands where the bubble would: the one box left is marked bare and holds no text of its own.
    const bubble = message.querySelector('.ds-chat-message__bubble')!;
    expect(bubble.classList.contains('is-bare')).toBe(true);
    expect(bubble.querySelector('.ds-chat-message__body, .ds-chat-message__text')).toBeNull();
    expect(message.querySelector('.ds-image-attachment__remove')).toBeNull();
    expect(message.querySelector(`button[aria-label="${t('composer.removeImage')}"]`)).toBeNull();
    done();
  });

  it('in the composer: it keeps its remove button', async () => {
    const onRemove = vi.fn();
    const { host, done } = await mount(
      <AttachmentList label="files">
        <ComposerThumbItems images={[{ key: 'i1', attachment: attachment('image/png') }]} onRemove={onRemove} />
      </AttachmentList>,
    );
    const remove = host.querySelector<HTMLButtonElement>(`button[aria-label="${t('composer.removeImage')}"]`)!;
    expect(remove).not.toBeNull();
    act(() => void remove.click());
    await act(async () => void (await new Promise((r) => setTimeout(r, 400))));
    expect(onRemove).toHaveBeenCalledWith('i1');
    done();
  });
});
