// A GitHub account that cannot send is not offered the sign-in again. A hook of a local bare repository refuses the push.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, commit, makeFixture, sh, type Fixture } from '../git/helpers';

const fake = vi.hoisted(() => ({ gh: '' }));
// Never the computer's own gh.
vi.mock('../../src/main/git/github-signin', async (orig) => ({
  ...(await orig<typeof import('../../src/main/git/github-signin')>()),
  findGh: () => fake.gh,
  sendsToGithubOverHttps: () => Promise.resolve(true),
}));

import { AutoPusher } from '../../src/main/git/autopush';
import { OrgManager } from '../../src/main/org/org-manager';
import { t } from '../../src/shared/strings';

let f: Fixture;
let manager: OrgManager;
let orgId: string;
let notices: string[];

const hook = () => path.join(f.bare, 'hooks', 'pre-receive');
const health = async () => (await manager.refreshHealth(orgId, false))!;
const signedIn = (yes: boolean) => fs.writeFileSync(fake.gh, `#!/bin/sh\nexit ${yes ? 0 : 1}\n`, { mode: 0o755 });

beforeEach(() => {
  f = makeFixture();
  vi.stubEnv('HOME', f.root);
  vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(f.root, 'gitconfig'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  fs.writeFileSync(path.join(f.root, 'gitconfig'), '');
  fs.writeFileSync(path.join(f.hq, 'org.yaml'), 'org:\n  name: Acme\n');
  fs.writeFileSync(path.join(f.hq, 'CLAUDE.md'), '# Acme\n');
  commit(f.hq, 'b.md');
  fs.writeFileSync(hook(), "#!/bin/sh\necho 'Authentication failed' >&2\nexit 1\n", { mode: 0o755 });
  fake.gh = path.join(f.root, 'gh');
  signedIn(true);
  notices = [];
  manager = new OrgManager({ dataDir: path.join(f.root, 'data'), settings: {} as never, broker: {} as never, serverScript: 's', nodePath: 'node', emit: (e) => void (e.type === 'notice' && notices.push(e.text)), bundled: () => null });
  orgId = manager.registry.add(f.hq).id;
});
afterEach(async () => {
  await manager.shutdown();
  vi.unstubAllEnvs();
  cleanup(f);
});

// Many real git processes in a row.
describe.skipIf(process.platform === 'win32')('a GitHub account that cannot send', { timeout: 60_000 }, () => {
  const config = () => fs.readFileSync(path.join(f.hq, '.git', 'config'), 'utf8');

  it('is said so, with no second sign-in, until sending works', async () => {
    const before = config();
    await manager.signInGithub(orgId, () => undefined);
    const refused = await health();
    expect(refused.syncProblem).toBe('permission');
    expect(refused.signInOffered).toBeUndefined();
    expect(config()).toBe(before);
    // The sync's own refusal reads as a missing sign-in: still the account.
    expect(await manager.sync(orgId)).toBe(false);
    expect((await health()).syncProblem).toBe('permission');
    fs.rmSync(hook());
    expect(await manager.sync(orgId)).toBe(true);
    expect((await health()).syncProblem).toBeUndefined();
    expect(execFileSync('git', ['-C', f.bare, 'log', '--oneline', 'main'], { encoding: 'utf8' })).toContain('add b.md');
  });

  /** The automatic sender, as activate() makes it. */
  const sender = (enabled: boolean) => {
    const pusher = new AutoPusher(f.hq, { enabled: () => enabled });
    (manager as unknown as { runtime(id: string): { pusher: AutoPusher } }).runtime(orgId).pusher = pusher;
    return pusher;
  };
  const sentLog = () => execFileSync('git', ['-C', f.bare, 'log', '--oneline', 'main'], { encoding: 'utf8' });
  /** GitHub has a commit this computer does not have. */
  const newerThere = (file: string) => {
    fs.writeFileSync(path.join(f.root, 'gitconfig'), '[user]\n\tname = Test\n\temail = test@example.com\n');
    const other = f.clone('other');
    commit(other, file);
    sh(other, 'push', '-q');
  };

  for (const enabled of [true, false]) it(`keeps the link and sends after a pull when GitHub has newer commits, automatic sending ${enabled ? 'on' : 'off'}`, async () => {
    fs.rmSync(hook());
    newerThere('theirs.md');
    // The remote asks for a sign-in until this org is linked to gh.
    const receive = path.join(f.root, 'receive-pack');
    fs.writeFileSync(receive, `#!/bin/sh\ngit -C '${f.hq}' config --get-all credential.https://github.com.helper | grep -q auth || { echo 'Authentication failed' >&2; exit 1; }\nexec git receive-pack "$@"\n`, { mode: 0o755 });
    sh(f.hq, 'config', 'remote.origin.receivepack', receive);
    sender(enabled);
    await manager.signInGithub(orgId, () => undefined);
    const after = await health();
    expect(after.syncProblem).toBeUndefined();
    expect(after.signInOffered).toBeUndefined();
    expect(config()).toContain('auth git-credential');
    expect(execFileSync('git', ['-C', f.bare, 'log', '--oneline', 'main'], { encoding: 'utf8' })).toContain('add b.md');
  });

  it('tries again on a click with automatic sending off', async () => {
    fs.rmSync(hook());
    newerThere('theirs.md');
    sender(false);
    await manager.retryPush(orgId);
    expect(sentLog()).toContain('add b.md');
  });

  it('ends a conflict on that click with the Ask state and no rebase left', async () => {
    fs.rmSync(hook());
    newerThere('b.md');
    fs.writeFileSync(path.join(f.root, 'other', 'b.md'), 'theirs\n');
    sh(path.join(f.root, 'other'), 'commit', '-qam', 'change b');
    sh(path.join(f.root, 'other'), 'push', '-q');
    // Started, as in the app: a sender that is not running drops what failed.
    await sender(false).start();
    expect(await manager.retryPush(orgId)).toBe(false);
    expect((await health()).conflict).toBeDefined();
    expect(fs.existsSync(path.join(f.hq, '.git', 'rebase-merge'))).toBe(false);
    expect(fs.existsSync(path.join(f.hq, '.git', 'rebase-apply'))).toBe(false);
  });

  it('claims no success for a link that stayed because it could not be undone', async () => {
    const lock = path.join(f.hq, '.git', 'config.lock');
    fs.writeFileSync(hook(), `#!/bin/sh\ngrep -q git-credential '${path.join(f.hq, '.git', 'config')}' && : > '${lock}'\necho 'Authentication failed' >&2\nexit 1\n`, { mode: 0o755 });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await manager.signInGithub(orgId, () => undefined);
    expect(notices).toEqual([t('notice.githubLinkStayed')]);
  });

  it('says so when sending still asks for a sign-in afterwards', async () => {
    // Nothing can be linked while another git holds the config.
    fs.writeFileSync(path.join(f.hq, '.git', 'config.lock'), '');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await manager.signInGithub(orgId, () => undefined);
    expect((await health()).githubSignIn?.error).toBe('notSent');
  });

  it('tells a second org that a sign-in is already open', async () => {
    fs.writeFileSync(fake.gh, '#!/bin/sh\n[ "$2" = status ] && exit 1\nexec sleep 30\n', { mode: 0o755 });
    const second = path.join(f.root, 'second');
    fs.mkdirSync(second);
    fs.writeFileSync(path.join(second, 'org.yaml'), 'org:\n  name: Beta\n');
    fs.writeFileSync(path.join(second, 'CLAUDE.md'), '# Beta\n');
    const otherId = manager.registry.add(second).id;
    const first = manager.signInGithub(orgId, () => undefined);
    await vi.waitFor(async () => expect((await health()).githubSignIn?.running).toBe(true));
    await manager.signInGithub(otherId, () => undefined);
    expect((await manager.refreshHealth(otherId, false))!.githubSignIn?.error).toBe('busy');
    manager.cancelGithubSignIn();
    await first;
    expect((await manager.refreshHealth(otherId, false))!.githubSignIn).toBeUndefined();
  });

  it('offers the sign-in again once gh is signed out', async () => {
    await manager.signInGithub(orgId, () => undefined);
    signedIn(false);
    await manager.sync(orgId);
    expect(await health()).toMatchObject({ syncProblem: 'signIn', signInOffered: true });
  });
});
