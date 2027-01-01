import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Prereqs } from '../../src/renderer/Prereqs';
import { PrereqBanner } from '../../src/renderer/PrereqBanner';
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
    expect(html).toContain(tn('req.left', 2));
  });
});

describe('failed add-on row in the wizard', () => {
  const ok: PrereqStatus = { ...none, claude: { found: true, path: '/c', version: '2.1.330', supported: true, range: '' }, signedIn: true, git: { found: true, version: '2.45', devToolsMissing: false } };
  const raw = 'No catalog or gates found in the folder /x/y';
  const draw = (code: 'missing' | 'unreadable' | 'check') =>
    renderToStaticMarkup(<Prereqs orgId={null} prereq={ok} signIn={{ running: false, url: null, error: null }} pluginAction={null} pluginReady={{ ok: false, error: raw, code }} onRecheck={noop} onRetry={noop} />);
  for (const [code, key] of [['missing', 'req.plugin.installFailed'], ['unreadable', 'req.plugin.unreadable'], ['check', 'req.plugin.check']] as const) {
    it(`${code}: message, Try again, Copy details, raw error only inside the fold`, () => {
      const out = draw(code);
      expect(out).toContain(t(key, { retry: t('prereq.plugin.tryAgain') }).replace(/'/g, '&#x27;'));
      expect(out).toContain('>Try again</button>');
      expect(out).toContain('>Copy details</button>');
      expect(out).toContain('<span>Show details</span></summary>');
      const fold = out.match(/<details[^>]*>[\s\S]*?<\/details>/)?.[0] ?? '';
      expect(fold).toContain(raw);
      expect(out.replace(fold, '')).not.toContain(raw);
      expect(out).not.toContain('error-text');
      expect(out.includes('>Download the app</button>')).toBe(code === 'missing');
    });
  }
});

describe('git license problem', () => {
  const license: PrereqStatus = { ...none, git: { found: false, version: null, devToolsMissing: false, cause: 'license', detail: 'You have not agreed' } };
  const text = () => t('req.git.license').replace(/'/g, '&#x27;');
  it('the Get ready row shows the license text and the install button, what git said only in the fold', () => {
    const out = renderToStaticMarkup(<Prereqs orgId={null} prereq={license} signIn={{ running: false, url: null, error: null }} pluginAction={null} pluginReady={null} onRecheck={noop} />);
    expect(out).toContain(text());
    expect(out).toContain('>Install Git</button>');
    expect(out).not.toContain('sudo');
    expect(out.replace(/<details[\s\S]*?<\/details>/g, '')).not.toContain('You have not agreed');
  });
  it('the banner shows the same text, the install button and Check again', () => {
    const good = { ...none, claude: { found: true, path: '/c', version: '2.1.330', supported: true, range: '' }, signedIn: true };
    const out = renderToStaticMarkup(<PrereqBanner orgId="A" prereq={{ ...good, git: license.git }} signIn={{ running: false, url: null, error: null }} pluginAction={null} onRecheck={noop} />);
    expect(out).toContain('role="alert"');
    expect(out).toContain(t('prereq.banner.title'));
    expect(out).toContain(text());
    expect(out).toContain('>Install Git</button>');
    expect(out).not.toContain('sudo');
    expect(out).toContain(t('prereq.checkAgain'));
  });
});
