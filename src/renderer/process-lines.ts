// What a line of running work says, for the side panel, the running work sheet and the org chart tooltip: the props of the
// design system's process lines, built from a dispatch and its helpers. No DOM, no clock of its own (the caller passes `nowMs`).
import type { DispatchItem, DispatchState as LineState, ProcessLineItem, ProcessLineProps } from '@ceo-of-agents/design-system';
import type { Dispatch, DispatchHelper } from '../shared/types';
import { formatLineDuration } from '../shared/duration';
import { modelFamily } from '../shared/model-label';
import { processKind } from '../shared/process-kind';
import { t, tn } from '../shared/strings';
import { dispatchElapsedMs, dispatchQuietText, dispatchTip, quietText } from './dispatch-logic';
import { modelName } from './org-chart-logic';

const TONE: Record<Dispatch['state'], LineState> = { running: 'working', done: 'done', failed: 'failed', stopped: 'stopped', unknown: 'unknown' };

const cap = (v: string): string => v.charAt(0).toUpperCase() + v.slice(1);
const oneLine = (v: string | undefined): string => (v ?? '').replace(/\s+/g, ' ').trim();

/** The kind of an agent and its word. Another kind is its own name; under `parent`, "mira-scout" reads "Scout". */
export function kindOf(agent: string, parent?: string): Pick<ProcessLineProps, 'kind'> & { kindLabel: string } {
  const kind = processKind(agent);
  if (kind !== 'other') return { kind, kindLabel: t(`process.kind.${kind}`) };
  const prefix = parent ? `${parent}-` : '';
  return { kind, kindLabel: cap(prefix && agent.startsWith(prefix) && agent.length > prefix.length ? agent.slice(prefix.length) : agent) };
}

/** The family on the line, the version in the tooltip and the sheet. The family comes from what was asked, so it does not change. */
export function modelsOf(x: { model?: string; modelId?: string }): { model?: string; fullModel?: string } {
  const model = modelFamily(x.model ?? x.modelId);
  const fullModel = modelName(x.modelId ?? x.model);
  return { ...(model ? { model } : {}), ...(fullModel ? { fullModel } : {}) };
}

/** Kind, name and model of a helper's line, with the title: its task, else its kind. */
function helperParts(agent: string, description: string, models: { model?: string; modelId?: string }, parent?: string) {
  const kind = kindOf(agent, parent);
  const title = description.trim() || kind.kindLabel;
  // Another kind has its name before the model, unless the name is already the title.
  return { ...kind, ...(kind.kind === 'other' && title !== kind.kindLabel ? { agentName: kind.kindLabel } : {}), title, ...modelsOf(models) };
}

const nowOf = (latest: string | undefined): string | undefined => (oneLine(latest) ? t('process.now', { step: oneLine(latest) }) : undefined);

/** One helper of a dispatched agent (only running ones are listed): no state mark. */
export function helperItem(h: DispatchHelper, dispatchAgent: string, nowMs: number): ProcessLineItem {
  const start = Date.parse(h.startedAt);
  return {
    id: h.id,
    ...helperParts(h.agent, h.description, h, dispatchAgent),
    time: formatLineDuration(Number.isFinite(start) ? nowMs - start : 0),
    now: nowOf(h.latest),
    hint: quietText(h.lastActivityAt, nowMs) ?? undefined,
  };
}

/** A sub-agent of the chief of staff or of a department chat: its line has an icon and a model. A department's own run has neither. */
export const isHelperRun = (d: Dispatch): boolean => !!d.by || d.departmentId === null;

export const stateLabelOf = (d: Dispatch): string => t(d.state === 'done' && d.helpers?.length ? 'dispatch.doneHelpers' : `dispatch.state.${d.state}`);

/** A dispatch as a row of the design system: the task alone, its state and time, and its helpers. */
export function dispatchItemOf(d: Dispatch, nowMs: number, cosName: string): DispatchItem {
  const elapsed = dispatchElapsedMs(d, nowMs);
  const helpers = d.helpers ?? [];
  const { title, ...parts } = isHelperRun(d) ? helperParts(d.agent, d.description, d) : { title: d.description.trim() || t('dispatch.noDescription') };
  return {
    id: d.id,
    ...parts,
    description: title,
    state: TONE[d.state],
    stateLabel: stateLabelOf(d),
    // With helpers still at work after the end, the words say it: no time.
    time: elapsed === null || (d.state === 'done' && helpers.length > 0) ? undefined : formatLineDuration(elapsed),
    now: d.state === 'running' ? nowOf(d.latest) : undefined,
    hint: dispatchQuietText(d, nowMs) ?? undefined,
    tooltip: dispatchTip(d, nowMs, cosName) || undefined,
    ...(helpers.length > 0
      ? {
          helpers: helpers.map((h) => helperItem(h, d.agent, nowMs)),
          helpersLabel: t('dispatch.helper.listLabel', { name: d.name }),
          helpersCount: tn('dispatch.name.helpers', helpers.length),
        }
      : {}),
  };
}
