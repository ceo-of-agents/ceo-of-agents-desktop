import { useEffect, useState } from 'react';
import { t } from '../shared/strings';
import { ArrowLeft } from './icons';
import { OrgChart, type OrgChartProps } from './OrgChart';
import { toggleMessage } from './org-chart-skills-logic';
import { Button } from './ui/Button';

/** How many different skills the org's roles use (what "Show skills" draws). */
export const distinctSkills = (org: NonNullable<OrgChartProps['skills']>['org']): number => new Set((org?.roles ?? []).flatMap((r) => r.skills.map((s) => s.ref))).size;

/**
 * The Org chart as a view in place of the thread: a quiet "Back to chat" at the top with the "Show skills" switch to its right
 * (a `role="switch"`, off by default, remembered per org), then the chart.
 */
export function OrgChartView({ onBack, ...chart }: OrgChartProps & { onBack(): void }) {
  const sk = chart.skills;
  const [message, setMessage] = useState('');
  const reload = sk?.reload;
  const orgId = sk?.orgId;
  // Opening the chart reads the skills again: the originals are compared now.
  useEffect(() => {
    reload?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);
  return (
    <div className="oc-view">
      <div className="oc-back">
        <Button variant="quiet" small icon={<ArrowLeft size={14} />} onClick={onBack}>
          {t('orgchart.back')}
        </Button>
        {sk && (
          <button
            type="button"
            role="switch"
            aria-checked={sk.show}
            className="oc-switch"
            onClick={() => {
              const next = !sk.show;
              sk.onShow(next);
              setMessage(toggleMessage(next, distinctSkills(sk.org)));
            }}
          >
            <span className="oc-switch-track" aria-hidden="true">
              <span className="oc-switch-knob" />
            </span>
            <span>{t('orgchart.skills.show')}</span>
          </button>
        )}
        <div className="sr-only" role="status" aria-live="polite">
          {message}
        </div>
      </div>
      <OrgChart {...chart} />
    </div>
  );
}
