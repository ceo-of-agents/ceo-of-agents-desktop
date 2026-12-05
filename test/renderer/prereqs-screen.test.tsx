import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Prereqs } from '../../src/renderer/Prereqs';
import { t, tn } from '../../src/shared/strings';
import type { PrereqStatus } from '../../src/shared/types';

const none: PrereqStatus = {
  claude: { found: false, path: null, version: null, supported: false, range: '' },
  signedIn: null,
  git: { found: false, version: null, devToolsMissing: false },
  plugin: null,
  checkedAt: 'now',
};
const noop = () => undefined;
const html = renderToStaticMarkup(<Prereqs orgId={null} prereq={none} signIn={{ running: false, url: null, error: null }} pluginAction={null} pluginReady={null} onRecheck={noop} />);

describe('requirements screen', () => {
  it('shows every requirement at once, each with what it is for', () => {
    for (const k of ['req.claude.purpose', 'req.signin.purpose', 'req.git.purpose', 'req.plugin.purpose', 'req.github.purpose']) expect(html).toContain(t(k).replace(/'/g, '&#x27;'));
  });
  it('marks GitHub as optional', () => {
    expect(html).toContain(t('prereq.status.optional'));
  });
  it('has one Check again for the whole list and says how many things are left', () => {
    expect(html.match(/>Check again<\/button>/g)).toHaveLength(1);
    expect(html).toContain(tn('req.left', 4));
  });
});
