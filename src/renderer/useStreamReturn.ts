// The way back from a stream opened by the label of an item's detail: the stream view's back button returns to that detail, over
// what was shown before. Any other move forgets it.
import { useCallback, useEffect, useState } from 'react';
import type { OrgId } from '../shared/types';
import type { MainView } from './view-logic';

export interface StreamReturn {
  orgId: OrgId;
  /** The item whose detail to open again. */
  code: string;
  /** The stream the label opened. */
  slug: string;
  /** What the main column showed. */
  view: MainView;
  /** The stream it showed, when `view` is a stream. */
  viewSlug: string | null;
}

export function useStreamReturn(orgId: OrgId | null, view: MainView, slug: string | null, covered: boolean) {
  const [back, setBack] = useState<StreamReturn | null>(null);
  const here = !!back && !covered && back.orgId === orgId && view === 'stream' && slug === back.slug;
  // Set in the same batch as the move to the stream, so this only sees the moves after it.
  useEffect(() => {
    if (back && !here) setBack(null);
  }, [back, here]);
  const forget = useCallback(() => setBack(null), []);
  return { back: here ? back : null, remember: setBack, forget };
}
