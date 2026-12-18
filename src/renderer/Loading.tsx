import { t } from '../shared/strings';
import { useDelayed } from './ui/hooks';

/** Loading an org (7): the layout stays; static placeholders (no shimmer) show after 300 ms, so a quick load never flashes them. This is the centre column; the top bar and the side panel's placeholders are the frame's other slots. */
export function Loading() {
  const show = useDelayed(true);
  return (
    <div className="ph-thread" role="status" aria-busy="true" aria-label={t('loading')}>
      {show && (
        <>
          <span className="ph-bar" style={{ width: '60%' }} />
          <span className="ph-bar" style={{ width: '80%' }} />
          <span className="ph-bar" style={{ width: '40%' }} />
        </>
      )}
    </div>
  );
}

/** The side panel's placeholders while an org loads. */
export function LoadingSide() {
  const show = useDelayed(true);
  return (
    <div className="side-panel" aria-hidden="true">
      {show && (
        <>
          <span className="ph-card" />
          <span className="ph-card" />
        </>
      )}
    </div>
  );
}
