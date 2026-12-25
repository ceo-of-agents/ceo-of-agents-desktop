// The running work of a node of the org chart, in its tooltip: the same lines as the side panel, with the kind in words
// (there is no second tooltip to open there). Not interactive.
import { ProcessLine, ProcessLineList } from '@ceo-of-agents/design-system';
import type { Dispatch } from '../shared/types';
import { dispatchItemOf } from './process-lines';

export function WorkLines({ dispatches, now, cosName }: { dispatches: Dispatch[]; now: number; cosName: string }) {
  const sorted = [...dispatches].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  return (
    <div className="work-lines">
      {sorted.map((d) => {
        const x = dispatchItemOf(d, now, cosName);
        return (
          <div className="work-lines__run" key={d.id}>
            <ProcessLine
              kind={x.kind}
              kindLabel={x.kindLabel}
              agentName={x.agentName}
              title={x.description}
              state={{ tone: x.state, label: x.stateLabel }}
              model={x.model}
              fullModel={x.fullModel}
              time={x.time}
              // A run with helpers does not say what it does now: its helpers say it.
              now={x.helpers ? undefined : x.now}
              hint={x.hint}
              showKind="family"
            />
            {x.helpers && (
              // Under a line with an icon the helpers start where its text does.
              <div className={x.kind ? 'work-lines__under' : undefined}>
                <ProcessLineList label={x.helpersLabel ?? ''} items={x.helpers} showKind="family" />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
