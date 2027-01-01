// What every chat process start waits for gives an org with no git identity one of its own.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_NAME } from '../../src/main/git/identity';
import type { OrgSessionDeps } from '../../src/main/org/org-session';

const seen = vi.hoisted(() => ({ deps: null as unknown }));
vi.mock('../../src/main/org/org-session', async (orig) => ({
  ...(await orig<typeof import('../../src/main/org/org-session')>()),
  OrgSession: class {
    constructor(_id: string, _path: string, _dir: string, deps: unknown) {
      seen.deps = deps;
    }
  },
}));

import { IDENTITY_CHECK_MS, OrgManager } from '../../src/main/org/org-manager';

let root: string;
let hq: string;
let manager: OrgManager;
let orgId: string;

const localName = () => execFileSync('git', ['-C', hq, 'config', '--local', 'user.name'], { encoding: 'utf8' }).trim();
const ready = () => {
  manager.session(orgId);
  return (seen.deps as OrgSessionDeps).pluginReady!();
};

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-ident-mgr-')));
  vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(root, 'gitconfig'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  hq = path.join(root, 'hq');
  fs.mkdirSync(hq);
  execFileSync('git', ['-C', hq, 'init', '-q']);
  manager = new OrgManager({ dataDir: path.join(root, 'data'), settings: {} as never, broker: {} as never, serverScript: 's', nodePath: 'node', emit: () => undefined, bundled: () => null });
  orgId = manager.registry.add(hq).id;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('git identity at a chat start', () => {
  it('is there before the process starts', async () => {
    await ready();
    expect(localName()).toBe(LOCAL_NAME);
  });

  it('is checked again only after the window', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    await ready();
    fs.writeFileSync(path.join(root, 'gitconfig'), '[user]\n\tname = Ann\n\temail = ann@example.com\n');
    clock.mockReturnValue(start + IDENTITY_CHECK_MS - 1);
    await ready();
    expect(localName()).toBe(LOCAL_NAME);
    clock.mockReturnValue(start + IDENTITY_CHECK_MS);
    await ready();
    expect(localName).toThrow();
  });

  it('is there when the plugin part fails, and the failure stays', async () => {
    vi.spyOn(manager as unknown as { pluginReady(id: string): Promise<void> }, 'pluginReady').mockRejectedValue(new Error('plugin'));
    await expect(ready()).rejects.toThrow('plugin');
    expect(localName()).toBe(LOCAL_NAME);
  });
});
