// A GitHub account that cannot send is not offered the sign-in again. A hook of a local bare repository refuses the push.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, commit, makeFixture, type Fixture } from '../git/helpers';

const fake = vi.hoisted(() => ({ gh: '' }));
// Never the computer's own gh.
vi.mock('../../src/main/git/github-signin', async (orig) => ({
  ...(await orig<typeof import('../../src/main/git/github-signin')>()),
  findGh: () => fake.gh,
  sendsToGithubOverHttps: () => Promise.resolve(true),
}));

import { OrgManager } from '../../src/main/org/org-manager';

let f: Fixture;
let manager: OrgManager;
let orgId: string;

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
  manager = new OrgManager({ dataDir: path.join(f.root, 'data'), settings: {} as never, broker: {} as never, serverScript: 's', nodePath: 'node', emit: () => undefined, bundled: () => null });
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

  it('offers the sign-in again once gh is signed out', async () => {
    await manager.signInGithub(orgId, () => undefined);
    signedIn(false);
    await manager.sync(orgId);
    expect(await health()).toMatchObject({ syncProblem: 'signIn', signInOffered: true });
  });
});
