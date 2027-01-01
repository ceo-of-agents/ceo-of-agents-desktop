// The progress and the failure of an install (prereq-fix-view.ts), drawn under a Get ready row or under the banner's checks.
import { Banner, Button, ProgressBar } from '@ceo-of-agents/design-system';
import { Details } from './command-box';
import type { FixView } from './prereq-fix-view';

/**
 * `withActions`: the place has no buttons of its own for them (the banner), so Cancel and the next step are drawn here.
 * `heading`: says what failed, where the place does not.
 */
export function PrereqFixProgress({ view, heading, withActions }: { view: FixView; heading?: string; withActions?: boolean }) {
  const { progress, status, failure, actions } = view;
  if (!status && !failure) return null;
  const cancel = withActions && view.running ? actions.find((a) => a.ghost) : undefined;
  const [first, second] = withActions && failure ? actions : [];
  // One element per phase for the eye and the ear: the bytes are said by the progress text, which is not announced.
  const line = status ? (
    <p role="status" className={view.showStatus ? 'prereq-fix__status' : 'sr-only'}>
      {status}
    </p>
  ) : null;
  const amount = progress ? <p className="prereq-fix__status">{progress.text}</p> : null;
  return (
    <div className={withActions ? 'prereq-fix prereq-fix--banner' : 'prereq-fix'}>
      {view.running ? (
        <div className="prereq-fix__head">
          <div>
            {line}
            {amount}
          </div>
          {cancel ? (
            <Button size="sm" variant="ghost" onClick={cancel.onClick}>
              {cancel.label}
            </Button>
          ) : null}
        </div>
      ) : null}
      {progress ? <ProgressBar label={progress.text} value={progress.value} max={progress.max} /> : null}
      {failure ? (
        <Banner
          tone="danger"
          role="alert"
          heading={heading}
          actionLabel={first?.label}
          onAction={first?.onClick}
          secondaryLabel={second?.label}
          onSecondary={second?.onClick}
          details={failure.detail ? <Details detail={failure.detail} /> : undefined}
        >
          {failure.error}
        </Banner>
      ) : null}
    </div>
  );
}
