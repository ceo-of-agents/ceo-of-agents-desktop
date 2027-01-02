// A fake `gh` script and a local bare repository stand for GitHub: no account, no network, no global git config.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_COPY, findGh, GithubLogin, helperValue, sendAfterSignIn, sendsToGithubOverHttps } from '../../src/main/git/github-signin';
import { run, type Runner } from '../../src/main/system/exec';
import { cleanup, commit, makeFixture, sh, type Fixture } from './helpers';

const TOKEN = 'gho_FAKEtokenNEVERshown0000';
const HELPER = 'credential.https://github.com.helper';

let f: Fixture;
beforeEach(() => {
  f = makeFixture();
  vi.stubEnv('HOME', f.root);
  vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(f.root, 'gitconfig'));
  fs.writeFileSync(path.join(f.root, 'gitconfig'), '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  cleanup(f);
});

/** `status` is the exit code of `auth status`; `login` the script of `auth login`. Every call is written to `calls`. */
function fakeGh(login: string, status = 1): string {
  const gh = path.join(f.root, 'gh');
  fs.writeFileSync(gh, `#!/bin/sh\necho "$*" >> '${f.root}/calls'\nif [ "$2" = status ]; then echo 'Token: ${TOKEN}'; exit ${status}; fi\n${login}\n`, { mode: 0o755 });
  return gh;
}
const calls = (): string[] => (fs.existsSync(path.join(f.root, 'calls')) ? fs.readFileSync(path.join(f.root, 'calls'), 'utf8').trim().split('\n') : []);
const CODE = `echo '! First copy your one-time code: AB12-CD34' >&2\necho 'Open this URL to continue in your web browser: https://github.com/login/device' >&2\necho '${TOKEN}'`;

describe.skipIf(process.platform === 'win32')('GithubLogin', () => {
  it('shows the code gh prints, waits for gh to end, and passes nothing else on', async () => {
    const logged = vi.spyOn(console, 'log');
    const errors = vi.spyOn(console, 'error');
    const codes: string[] = [];
    const outcome = await new GithubLogin().run(fakeGh(CODE), (c) => codes.push(c));
    expect(outcome).toBe('signedIn');
    expect(codes).toEqual(['AB12-CD34']);
    expect(calls()).toEqual(['auth status --hostname github.com', 'auth login --hostname github.com --git-protocol https --web']);
    expect(JSON.stringify([codes, outcome, logged.mock.calls, errors.mock.calls])).not.toContain(TOKEN);
  });

  it('starts no second sign-in when gh is signed in already', async () => {
    expect(await new GithubLogin().run(fakeGh('exit 1', 0), () => undefined)).toBe('signedIn');
    expect(calls()).toEqual(['auth status --hostname github.com']);
  });

  it('says when gh fails', async () => {
    expect(await new GithubLogin().run(fakeGh('echo nope >&2; exit 1'), () => undefined)).toBe('failed');
    expect(await new GithubLogin().run(path.join(f.root, 'no-such-gh'), () => undefined)).toBe('failed');
  });

  it('can be cancelled while waiting', async () => {
    const login = new GithubLogin();
    const done = login.run(fakeGh(`${CODE}\nexec sleep 30`), () => login.cancel());
    expect(await done).toBe('cancelled');
  });

  it('stops waiting after the time limit', async () => {
    expect(await new GithubLogin({ timeoutMs: 200 }).run(fakeGh('exec sleep 30'), () => undefined)).toBe('timeout');
  });

  it('finds gh on the PATH and nowhere relative', () => {
    const gh = fakeGh('exit 0');
    expect(findGh({ PATH: `.:${f.root}` })).toBe(gh);
    expect(findGh({ PATH: path.join(f.root, 'nothing') })).toBeNull();
  });
});

describe('sendAfterSignIn', () => {
  const local = (): string => sh(f.hq, 'config', '--local', '--list');
  /** The push is refused for `failures` times with git's sign-in message, then goes through to the bare repository. */
  const refusing = (failures: number, message = "fatal: Authentication failed for 'https://github.com/acme/hq.git/'"): Runner => {
    let left = failures;
    return (cmd, args, opts) => (args.includes('push') && left-- > 0 ? Promise.resolve({ code: 128, stdout: '', stderr: message, error: null }) : run(cmd, args, opts));
  };

  it('changes nothing when sending works without', async () => {
    commit(f.hq, 'b.md');
    const before = fs.readFileSync(path.join(f.hq, '.git', 'config'), 'utf8');
    expect(await sendAfterSignIn(f.hq, '/opt/gh', run)).toEqual({ ok: true, problem: null, linked: false });
    expect(fs.readFileSync(path.join(f.hq, '.git', 'config'), 'utf8')).toBe(before);
    expect(fs.existsSync(path.join(f.hq, '.git', CONFIG_COPY))).toBe(false);
  });

  it('links this org only, keeping a copy of its config first', async () => {
    commit(f.hq, 'b.md');
    const before = fs.readFileSync(path.join(f.hq, '.git', 'config'), 'utf8');
    expect(await sendAfterSignIn(f.hq, '/opt/gh', refusing(1))).toEqual({ ok: true, problem: null, linked: true });
    expect(fs.readFileSync(path.join(f.hq, '.git', CONFIG_COPY), 'utf8')).toBe(before);
    expect(sh(f.hq, 'config', '--local', '--get-all', HELPER)).toBe(`\n${helperValue('/opt/gh')}\n`);
    expect(fs.readFileSync(path.join(f.root, 'gitconfig'), 'utf8')).toBe('');
    // Again: nothing is added twice.
    commit(f.hq, 'c.md');
    const linked = local();
    expect((await sendAfterSignIn(f.hq, '/opt/gh', refusing(1))).linked).toBe(false);
    expect(local()).toBe(linked);
  });

  it('says when the account is not allowed', async () => {
    commit(f.hq, 'b.md');
    const r = await sendAfterSignIn(f.hq, '/opt/gh', refusing(2, 'remote: Permission to acme/hq.git denied to someone.'));
    expect(r).toMatchObject({ ok: false, problem: 'permission' });
  });

  it('offers a sign-in only for https on github.com', async () => {
    for (const [url, yes] of [['https://github.com/acme/hq.git', true], ['git@github.com:acme/hq.git', false], ['https://example.org/acme/hq.git', false], ['https://github.com.example.org/a/b', false]] as const) {
      sh(f.hq, 'remote', 'set-url', 'origin', url);
      expect(await sendsToGithubOverHttps(f.hq)).toBe(yes);
    }
  });

  it('quotes the path of gh for the shell', () => {
    expect(helperValue("/a b/it's/gh")).toBe(`!'/a b/it'\\''s/gh' auth git-credential`);
  });
});
