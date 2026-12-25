// Elapsed time in plain words: "40 s", "2 min 5 s".
import { t } from './strings';

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return t('activity.seconds', { n: total });
  return t('activity.minutes', { m: Math.floor(total / 60), s: total % 60 });
}

/**
 * The time of a line of running work and of the org chart: "26 s" and "1 min 4 s" under 10 minutes, then "20 min", from one
 * hour "1 h 5 min". Other places keep `formatDuration`.
 */
export function formatLineDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 600) return formatDuration(ms);
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return t('activity.minutesOnly', { m: minutes });
  return t('activity.hours', { h: Math.floor(minutes / 60), m: minutes % 60 });
}
