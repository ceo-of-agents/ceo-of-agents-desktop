import { useEffect, useState } from 'react';
import type { ScheduledViewData } from '../shared/scheduled';
import type { OrgId } from '../shared/types';
import { api } from './api';
import { OrgChart, type ChartScheduledProps, type OrgChartProps } from './OrgChart';
import { toggleMessage } from './org-chart-skills-logic';

/** How many different skills the org's roles use (what "Show skills" draws). */
export const distinctSkills = (org: NonNullable<OrgChartProps['skills']>['org']): number => new Set((org?.roles ?? []).flatMap((r) => r.skills.map((s) => s.ref))).size;

/**
 * The Org chart as a view in place of the thread: the design system's chart with its "Back to chat" and the "Show skills" switch
 * (off by default, remembered per org). The view reads the org's skills again when it opens and says what the switch did.
 */
export function OrgChartView({ onBack, scheduledFor, ...chart }: Omit<OrgChartProps, 'scheduled'> & { onBack(): void; scheduledFor?: { orgId: OrgId } & Omit<ChartScheduledProps, 'data'> }) {
  const scheduledOrg = scheduledFor?.orgId;
  // The tasks of the org as the app holds them: no process, so opening the chart reads nothing from Claude. Kept with their org.
  const [read, setRead] = useState<{ orgId: OrgId; data: ScheduledViewData } | null>(null);
  useEffect(() => {
    if (!scheduledOrg) return;
    let alive = true;
    let latest = 0;
    const load = () => {
      const mine = ++latest;
      api()
        .getScheduledStored(scheduledOrg)
        .then((data) => alive && mine === latest && setRead({ orgId: scheduledOrg, data }))
        .catch(() => undefined);
    };
    load();
    const off = api().onEvent((e) => e.type === 'scheduled' && e.orgId === scheduledOrg && load());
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
  const scheduled = scheduledFor
    ? { data: read && read.orgId === scheduledFor.orgId ? read.data : null, problems: scheduledFor.problems, onOpen: scheduledFor.onOpen, onOpenTask: scheduledFor.onOpenTask }
    : undefined;
  return <OrgChart {...chart} skills={skills} scheduled={scheduled} onBack={onBack} skillsStatus={message} />;
}
