import { describe, expect, it } from 'vitest';
import { childEnv, makeLaunchdSshSock } from '../../src/main/system/exec';

describe('childEnv', () => {
  it('passes HOME, SSH_AUTH_SOCK and PATH through and adds the usual bin folders', () => {
    const env = childEnv({}, { HOME: '/h', SSH_AUTH_SOCK: '/s/agent', PATH: '/x' }, () => '/launchd/sock', 'darwin');
    expect(env.HOME).toBe('/h');
    expect(env.SSH_AUTH_SOCK).toBe('/s/agent');
    expect(env.PATH?.startsWith('/x:')).toBe(true);
    expect(env.PATH).toContain('/opt/homebrew/bin');
    expect(env.GIT_TERMINAL_PROMPT).toBe('0');
  });
  it('fills a missing SSH_AUTH_SOCK from launchd, and HOME from the OS', () => {
    const env = childEnv({}, { PATH: '/x' }, () => '/launchd/sock');
    expect(env.SSH_AUTH_SOCK).toBe('/launchd/sock');
    expect(env.HOME).toBeTruthy();
  });
  it('leaves SSH_AUTH_SOCK unset when nobody knows it, and does not ask launchd when the app has it', () => {
    expect(childEnv({}, { PATH: '/x' }, () => null).SSH_AUTH_SOCK).toBeUndefined();
    let asked = false;
    childEnv({}, { SSH_AUTH_SOCK: '/s' }, () => ((asked = true), null));
    expect(asked).toBe(false);
  });
  it('extra wins', () => {
    expect(childEnv({ SSH_AUTH_SOCK: '/mine' }, { SSH_AUTH_SOCK: '/s' }).SSH_AUTH_SOCK).toBe('/mine');
  });
});

describe('makeLaunchdSshSock', () => {
  it('does not cache a null answer, and remembers a found socket', () => {
    const answers: Array<string | Error> = [new Error('not set'), '', '/launchd/sock\n', '/other'];
    let calls = 0;
    const get = makeLaunchdSshSock(() => {
      const a = answers[calls++];
      if (a instanceof Error) throw a;
      return a;
    }, 'darwin');
    expect(get()).toBeNull();
    expect(get()).toBeNull();
    expect(get()).toBe('/launchd/sock');
    expect(get()).toBe('/launchd/sock');
    expect(calls).toBe(3);
  });
  it('asks nobody off macOS', () => {
    expect(makeLaunchdSshSock(() => '/x', 'linux')()).toBeNull();
  });
});
