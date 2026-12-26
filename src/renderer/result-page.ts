// The isolated page of the result shown beside the chat, as the window holds it: asked for by address, closed when the result is no
// longer shown. The page itself is a native view of the main process; `ResultPage.tsx` says where it goes.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppEvent, PageOpened, ResultState } from '../shared/types';
import { api } from './api';
import type { ResultAddress } from './result-panel';
import { resultKeyOf } from './result-content-store';

export interface ResultPageState {
  phase: 'opening' | 'ok' | 'stopped' | 'refused';
  /** Why it is refused. */
  refusal?: Exclude<ResultState, 'ok'>;
  /** The version of the file the page was loaded from. */
  version: string | null;
  /** The page asks for the internet. */
  blocked: boolean;
  /** It had the keyboard when it stopped. */
  hadFocus: boolean;
}

export interface ResultPageHandle extends ResultPageState {
  /** Loads the file again. */
  update(): void;
  /** Opens a stopped page again. */
  reopen(): void;
}

const OPENING: ResultPageState = { phase: 'opening', version: null, blocked: false, hadFocus: false };

export function useResultPage(address: ResultAddress | null, onKey: (key: 'Escape' | 'F6') => void): ResultPageHandle {
  const key = address ? resultKeyOf(address) : '';
  const [held, setHeld] = useState<ResultPageState & { key: string }>({ ...OPENING, key: '' });
  const [attempt, setAttempt] = useState(0);
  const keys = useRef(onKey);
  keys.current = onKey;
  const latest = useRef(address);
  latest.current = address;
  /** Grows with every page asked for: the answer to an earlier one is ignored. */
  const seq = useRef(0);

  const ask = useCallback((what: 'openPage' | 'updatePage', at: ResultAddress) => {
    const mine = ++seq.current;
    const key = resultKeyOf(at);
    const answer = (opened: PageOpened | null): void => {
      if (mine !== seq.current) return;
      setHeld((now) => {
        const blockedSaid = now.key === key && now.blocked;
        if (opened?.state === 'ok') return { key, phase: 'ok', version: opened.version, blocked: opened.blocked || blockedSaid, hadFocus: false };
        // An event may have said it already, with more.
        if (opened?.state === 'stopped') return now.key === key && now.phase === 'stopped' ? now : { ...OPENING, key, phase: 'stopped' };
        return { ...OPENING, key, phase: 'refused', refusal: opened?.state ?? 'unreadable' };
      });
    };
    void api()[what](at.orgId, at.threadId, at.entryId, at.n).then(answer, () => answer(null));
  }, []);

  useEffect(() => {
    const at = latest.current;
    if (!at) return;
    const off = api().onEvent?.((e: AppEvent) => {
      if (e.type !== 'page-stopped' && e.type !== 'page-blocked' && e.type !== 'page-key') return;
      if (resultKeyOf(e) !== key) return;
      if (e.type === 'page-key') keys.current(e.key);
      else if (e.type === 'page-blocked') setHeld((now) => ({ ...(now.key === key ? now : { ...OPENING, key }), blocked: true }));
      else setHeld((now) => ({ ...OPENING, key, phase: 'stopped', blocked: now.key === key && now.blocked, hadFocus: e.hadFocus }));
    });
    setHeld({ ...OPENING, key });
    ask('openPage', at);
    return () => {
      off?.();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a counter, not an element
      seq.current++;
      void api().closePage(at.orgId, at.threadId, at.entryId, at.n)?.catch(() => undefined);
    };
  }, [key, attempt, ask]);

  const update = useCallback(() => {
    const at = latest.current;
    if (!at) return;
    setHeld((now) => ({ ...now, phase: 'opening', blocked: false }));
    ask('updatePage', at);
  }, [ask]);
  const reopen = useCallback(() => setAttempt((n) => n + 1), []);

  return { ...(address && held.key === key ? held : OPENING), update, reopen };
}
