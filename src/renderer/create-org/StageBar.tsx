// The stage bar of the create flow: Get ready, Describe your company, Build, Meet your chief of staff, each with a rough time.
import { t } from '../../shared/strings';
import { STAGES, STAGE_MINUTES, stageLabelKey, stageStateOf, stageTimeKey, type Stage } from '../create-org-flow';
import { Check } from '../icons';

export function StageBar({ current }: { current: Stage }) {
  return (
    <ol className="co-stages" aria-label={t('createOrg.stages')}>
      {STAGES.map((s, i) => {
        const state = stageStateOf(s, current);
        const time = stageTimeKey(s);
        return (
          <li key={s} className={`co-stage ${state}`} aria-current={state === 'current' ? 'step' : undefined}>
            <span className="co-stage-n" aria-hidden="true">
              {state === 'done' ? <Check size={10} strokeWidth={3} /> : i + 1}
            </span>
            <span>{t(stageLabelKey(s))}</span>
            {time && <span className="co-stage-time">{t(time, { minutes: STAGE_MINUTES[s] ?? 0 })}</span>}
          </li>
        );
      })}
    </ol>
  );
}
