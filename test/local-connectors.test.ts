import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { claudeConfigFile, readLocalConnectors } from '../src/main/hq/local-connectors';

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-lc-'));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

describe('readLocalConnectors', () => {
  it('lists names, transport and target only; never env, headers or query', () => {
    const d = tmp();
    const file = path.join(d, '.claude.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        oauthAccount: { emailAddress: 'x@example.com' },
        projects: {
          [d]: {
            mcpServers: {
              b: { type: 'http', url: 'https://example.com/m?token=SECRET', headers: { A: 'SECRET' } },
              a: { type: 'stdio', command: 'node', args: ['SECRET'], env: { K: 'SECRET' } },
              'bad name': { command: 'x' },
            },
          },
          '/other': { mcpServers: { z: { command: 'z' } } },
        },
      }),
    );
    const out = readLocalConnectors(d, file);
    expect(out).toEqual([
      { name: 'a', transport: 'stdio', target: 'node' },
      { name: 'b', transport: 'http', target: 'https://example.com/m' },
    ]);
    expect(JSON.stringify(out)).not.toContain('SECRET');
  });
  it('returns an empty list for a missing or broken file', () => {
    const d = tmp();
    expect(readLocalConnectors(d, path.join(d, 'none.json'))).toEqual([]);
    fs.writeFileSync(path.join(d, 'bad.json'), '{');
    expect(readLocalConnectors(d, path.join(d, 'bad.json'))).toEqual([]);
  });
  it('finds the config in CLAUDE_CONFIG_DIR, else the home folder', () => {
    expect(claudeConfigFile({ CLAUDE_CONFIG_DIR: '/c' }, '/h')).toBe(path.join('/c', '.claude.json'));
    expect(claudeConfigFile({}, '/h')).toBe(path.join('/h', '.claude.json'));
  });
});
