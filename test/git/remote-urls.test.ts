// The remotes of a folder, with a failure told apart from none. Real git, on folders made here: nothing reaches the network.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readRemoteUrls, remoteUrls } from '../../src/main/git/git';
import type { Runner } from '../../src/main/system/exec';

const failing: Runner = () => Promise.resolve({ code: 128, stdout: '', stderr: 'fatal', error: null });
let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-remotes-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('the remotes, or that they cannot be read', () => {
  it('reads the addresses, and none when there is no remote or no repository', async () => {
    expect(await readRemoteUrls(dir)).toEqual([]);
    execFileSync('git', ['init', '--quiet', dir]);
    expect(await readRemoteUrls(dir)).toEqual([]);
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/example/notes.git']);
    expect(await readRemoteUrls(dir)).toEqual(['https://github.com/example/notes.git']);
  });

  it('is null when git fails on a repository, also from a folder inside it, or on a folder that is not there', async () => {
    execFileSync('git', ['init', '--quiet', dir]);
    const inside = path.join(dir, 'hq');
    fs.mkdirSync(inside);
    for (const folder of [dir, inside, path.join(dir, 'gone')]) expect(await readRemoteUrls(folder, failing)).toBeNull();
    expect(await remoteUrls(dir, failing)).toEqual([]);
  });
});
