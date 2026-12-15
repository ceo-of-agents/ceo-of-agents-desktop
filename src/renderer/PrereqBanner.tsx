import { t } from '../shared/strings';
import type { PluginActionState, PrereqStatus, SignInState } from '../shared/types';
import { api } from './api';
import { CommandFix } from './CommandFix';
import { gitFixCommand } from './git-fix';
import { prereqChecks } from './logic';
import { isWindows } from './platform';
import { requirementRows } from './requirements-logic';
import { Button } from './ui/Button';

interface Props {
  orgId: string;
  prereq: PrereqStatus;
  signIn: SignInState;
  pluginAction: PluginActionState | null;
  onRecheck(): void;
}

/**
 * Shown at the top of an org whose checks passed before and now fail: the org stays in view, sending is paused.
 * Each failing check says the same thing as the Get ready screen (same row builder).
 */
export function PrereqBanner({ orgId, prereq, signIn, pluginAction, onRecheck }: Props) {
  const failing = new Set<string>(prereqChecks(prereq).filter((c) => c.ok === false).map((c) => c.id));
  const rows = requirementRows({ prereq, signIn, pluginAction, rechecking: false, windows: isWindows() }).filter((r) => failing.has(r.id));
  return (
    <div className="prereq-banner" role="alert">
      <div className="pb-title">{t('prereq.banner.title')}</div>
      {rows.map((r) => {
        const gitCommand = r.id === 'git' ? gitFixCommand(prereq.git) : null;
        const command = gitCommand ?? (r.id === 'claude' ? r.update?.command ?? null : null);
        return (
          <div className="pb-row" key={r.id}>
            <div>{t(r.textKey, r.textVars)}</div>
            {command && <CommandFix command={command} />}
            {r.id === 'signin' && !signIn.running && (
              <div className="check-actions">
                <Button variant="primary" small onClick={() => void api().signIn()}>{t(signIn.error ? 'prereq.signIn.again' : 'prereq.signIn')}</Button>
              </div>
            )}
            {r.id === 'plugin' && prereq.plugin && prereq.plugin.state !== 'ok' && (
              <div className="check-actions">
                <Button variant="primary" small loading={!!pluginAction?.running && pluginAction.action === 'install'} loadingLabel={t('prereq.plugin.installing')} onClick={() => void api().installPlugin(orgId)}>
                  {t('prereq.plugin.install')}
                </Button>
              </div>
            )}
            {r.link && (
              <a
                href={r.link.url}
                className="link"
                onClick={(e) => {
                  e.preventDefault();
                  void api().openExternal(r.link?.url as string);
                }}
              >
                {t(r.link.labelKey)}
              </a>
            )}
          </div>
        );
      })}
      <div className="check-actions">
        <Button small onClick={onRecheck}>{t('prereq.checkAgain')}</Button>
      </div>
    </div>
  );
}
