// @vitest-environment jsdom
// The user's own picture reaches the chat through the shared avatar helper when it is fetched later (not already cached), not only when cached.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { Entry, type ChatAvatars } from '../../src/renderer/ThreadView';
import { LooksContext } from '../../src/renderer/look-context';
import { clearLookPictures } from '../../src/renderer/look-picture-cache';
import { CUSTOM_DEFAULT, resolveLook } from '../../src/shared/looks';
import type { CoaApi, ThreadEntry } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const noop = () => undefined;

it("the user's picture is fetched and drawn on their message, with the initial only as the fallback underneath", async () => {
  clearLookPictures();
  window.coa = { getLookPicture: () => Promise.resolve('data:image/png;base64,ME'), openExternal: () => Promise.resolve() } as unknown as CoaApi;
  const look = resolveLook({ subject: 'ceo', name: 'ceo', entry: { picture: true }, roleDefault: CUSTOM_DEFAULT, picture: { exists: true, valid: true, stamp: '1-2' } });
  const avatars: ChatAvatars = { you: { name: 'You', look, target: { kind: 'ceo' } }, self: { name: 'Ada', look, target: { kind: 'cos' } } };
  const entry = { id: 'u', kind: 'user', author: 'You', text: 'hi', time: '2026-12-05T10:00:00Z' } as ThreadEntry;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <LooksContext.Provider value={{ orgId: 'o1', openLook: noop }}>
        <Entry entry={entry} orgId="o1" speaker="Ada" first fresh={false} action={null} onGo={noop} onRetry={noop} onStart={noop} onAskNote={noop} avatars={avatars} />
      </LooksContext.Provider>,
    ),
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(host.querySelector('.ds-chat-message--you img.ds-avatar__image')?.getAttribute('src')).toBe('data:image/png;base64,ME');
  act(() => root.unmount());
  host.remove();
});
