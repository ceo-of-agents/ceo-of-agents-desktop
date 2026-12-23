// "Check again" for an install of Claude Code the app cannot update: the top bar's popover and the chat's line both use it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

/** `still` is the version found again after a check that changed nothing. The state starts over each time `active` changes. */
export function useClaudeManualCheck(active: boolean) {
  const [checking, setChecking] = useState(false);
  const [still, setStill] = useState<string | null>(null);
  // A check that answers after the update went away is dropped.
  const episode = useRef(0);
  useEffect(
    () => () => {
      episode.current++;
      setChecking(false);
      setStill(null);
    },
    [active],
  );
  const check = () => {
    const asked = episode.current;
    setChecking(true);
    api()
      .getClaudeUpdate(true)
      .then((s) => {
        if (asked === episode.current) setStill(s.state === 'available' ? s.current : null);
      })
      .catch(() => undefined)
      .finally(() => {
        if (asked === episode.current) setChecking(false);
      });
  };
  const forget = useCallback(() => setStill(null), []);
  return { checking, still, check, forget };
}
