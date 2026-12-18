import { useEffect, useState } from 'react';
import { OrgChart, type OrgChartProps } from './OrgChart';
import { toggleMessage } from './org-chart-skills-logic';

/** How many different skills the org's roles use (what "Show skills" draws). */
export const distinctSkills = (org: NonNullable<OrgChartProps['skills']>['org']): number => new Set((org?.roles ?? []).flatMap((r) => r.skills.map((s) => s.ref))).size;

/**
 * The Org chart as a view in place of the thread: the design system's chart with its "Back to chat" and the "Show skills" switch
 * (off by default, remembered per org). The view reads the org's skills again when it opens and says what the switch did.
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
  const skills = sk
    ? {
        ...sk,
        onShow: (next: boolean) => {
          sk.onShow(next);
          setMessage(toggleMessage(next, distinctSkills(sk.org)));
        },
      }
    : undefined;
  return <OrgChart {...chart} skills={skills} onBack={onBack} skillsStatus={message} />;
}
