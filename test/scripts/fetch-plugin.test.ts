import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isFetched, manifestVersion, readPin, verifyPlugin } from '../../scripts/fetch-plugin.mjs';

const COMMIT = '8bad8eef72d024e8200600fb89223d7189d7ca97';
const pin = { version: '0.28.0', tag: 'v0.28.0', commit: COMMIT, repo: 'owner/plugin' };

let root: string;
const writeManifest = (dir: string, version: string) => {
  fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ version }));
};
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-fetch-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('verifyPlugin', () => {
  it('accepts the pinned commit and version', () => {
    writeManifest(root, '0.28.0');
    expect(verifyPlugin(pin, root, COMMIT)).toEqual([]);
  });
  it('reports another commit, another version and a missing manifest', () => {
    writeManifest(root, '0.27.0');
    expect(verifyPlugin(pin, root, 'f'.repeat(40))).toEqual([expect.stringContaining('commit is'), expect.stringContaining('version is 0.27.0')]);
    expect(verifyPlugin(pin, path.join(root, 'none'), COMMIT)).toEqual([expect.stringContaining('no version')]);
  });
});

describe('isFetched and readPin', () => {
  it('skips the fetch only for the pinned version at the pinned commit', () => {
    const dir = path.join(root, 'ceo-of-agents');
    expect(isFetched(pin, dir)).toBe(false);
    writeManifest(dir, '0.28.0');
    expect(isFetched(pin, dir)).toBe(false); // no commit marker
    fs.writeFileSync(`${dir}.commit`, `${COMMIT}\n`);
    expect(isFetched(pin, dir)).toBe(true);
    expect(isFetched({ ...pin, commit: 'a'.repeat(40) }, dir)).toBe(false);
    expect(isFetched({ ...pin, version: '0.29.0' }, dir)).toBe(false);
    expect(manifestVersion(dir)).toBe('0.28.0');
  });
  it('reads the repo pin file and rejects a short commit', () => {
    const real = readPin(path.join(__dirname, '..', '..', 'plugin-pin.json'));
    expect(real.tag).toBe(`v${real.version}`);
    const file = path.join(root, 'pin.json');
    fs.writeFileSync(file, JSON.stringify({ ...pin, commit: 'abc' }));
    expect(() => readPin(file)).toThrow(/40-character/);
    fs.writeFileSync(file, JSON.stringify({ version: '1.0.0' }));
    expect(() => readPin(file)).toThrow(/missing/);
  });
});
