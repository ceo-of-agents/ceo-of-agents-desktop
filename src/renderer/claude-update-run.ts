import { useState } from 'react';
import type { ClaudeUpdateResult } from '../shared/types';
import { api } from './api';

/** "Update for me" on the requirements screen and banner: main runs the update; `onDone` checks everything again. */
export function useClaudeUpdateRun(onDone: () => void) {
  const [updating, setUpdating] = useState(false);
  const [failure, setFailure] = useState<Extract<ClaudeUpdateResult, { ok: false }> | null>(null);
  const run = () => {
    setUpdating(true);
    setFailure(null);
    api()
      .updateClaude()
      .then((r) => {
        if (r.ok) onDone();
        else setFailure(r);
      })
      .catch((e: unknown) => setFailure({ ok: false, error: e instanceof Error ? e.message : String(e) }))
      .finally(() => setUpdating(false));
  };
  return { updating, failure, run };
}
