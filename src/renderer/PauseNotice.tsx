// Above the composer while sending is paused: what is missing and the button that fixes it. Progress, failures and the
// sign-in help stay in the top banner.
import { useContext } from 'react';
import { Banner } from '@ceo-of-agents/design-system';
import { t } from '../shared/strings';
import { BlockedContext } from './blocked-context';
import { prereqChecklist } from './prereq-checklist';

export function PauseNotice() {
  const b = useContext(BlockedContext);
  if (!b?.prereq) return null;
  const { checks } = prereqChecklist({ ...b, prereq: b.prereq, update: { running: b.update.updating || b.updateRunning, run: b.update.run } });
  // A failing Python pauses nothing.
  const check = checks.find((c) => c.id !== 'python');
  if (!check) return null;
  const fix = check.fix;
  return (
    <div className="pause-notice">
      <Banner {...(fix ? { actionLabel: fix.loading && fix.loadingLabel ? fix.loadingLabel : fix.label, onAction: fix.run, actionBusy: fix.loading } : {})}>
        {check.id === 'signin' && b.signIn.running ? t('prereq.signIn.signingIn') : check.short}
      </Banner>
    </div>
  );
}
