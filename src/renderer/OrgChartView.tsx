import { useEffect, useState } from 'react';
import type { OrgId } from '../shared/types';
import { api } from './api';
import { OrgChart, type OrgChartProps } from './OrgChart';
import { toggleMessage } from './org-chart-skills-logic';

/** How many different skills the org's roles use (what "Show skills" draws). */
export const distinctSkills = (org: NonNullable<OrgChartProps['skills']>['org']): number => new Set((org?.roles ?? []).flatMap((r) => r.skills.map((s) => s.ref))).size;

/**
 * The Org chart as a view in place of the thread: the design system's chart with its "Back to chat" and the "Show skills" switch
 * (off by default, remembered per org). The view reads the org's skills again when it opens and says what the switch did.
 */
export function OrgChartView({ onBack, scheduledFor, ...chart }: Omit<OrgChartProps, 'scheduled'> & { onBack(): void; scheduledFor?: { orgId: OrgId; onOpen(owner: string): void } }) {
  const scheduledOrg = scheduledFor?.orgId;
  // The tasks of the org by who is in charge, from its record: no process. Kept with their org.
  const [counts, setCounts] = useState<{ orgId: OrgId; of: Record<string, number> } | null>(null);
  useEffect(() => {
    if (!scheduledOrg) return;
    let alive = true;
    let latest = 0;
    const read = () => {
      const mine = ++latest;
      api()
        .getScheduledCounts(scheduledOrg)
        .then((of) => alive && mine === latest && setCounts({ orgId: scheduledOrg, of }))
        .catch(() => undefined);
    };
    read();
    const off = api().onEvent((e) => e.type === 'scheduled' && e.orgId === scheduledOrg && read());
    return () => {
      alive = false;
      off();
    };
  }, [scheduledOrg]);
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
  const scheduled = scheduledFor && counts?.orgId === scheduledOrg ? { counts: counts!.of, onOpen: scheduledFor.onOpen } : undefined;
  return <OrgChart {...chart} skills={skills} scheduled={scheduled} onBack={onBack} skillsStatus={message} />;
}
