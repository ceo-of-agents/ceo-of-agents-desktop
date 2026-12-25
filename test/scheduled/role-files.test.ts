// The two files a department's task works by. All data is invented.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { roleFilesOf } from '../../src/main/scheduled/role-files';

const DEPTS = [{ id: 'mkt', agent: 'mia' }];
const FILES = { agent: '.claude/agents/mia.md', charter: 'departments/mkt/charter.md' };

let tmp: string;
const write = (file: string, text = 'x') => {
  fs.mkdirSync(path.dirname(path.join(tmp, file)), { recursive: true });
  fs.writeFileSync(path.join(tmp, file), text);
};

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-role-'));
  write(FILES.agent);
  write(FILES.charter);
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('roleFilesOf', () => {
  it('gives the agent file and the charter, relative to the org', () => {
    expect(roleFilesOf(tmp, DEPTS, 'mkt')).toStrictEqual(FILES);
  });

  it('finds an agent file by the name in its frontmatter', () => {
    fs.rmSync(path.join(tmp, FILES.agent));
    write('.claude/agents/marketing.md', '---\nname: mia\n---\nHello\n');
    expect(roleFilesOf(tmp, DEPTS, 'mkt')).toStrictEqual({ ...FILES, agent: '.claude/agents/marketing.md' });
  });

  it.each(['agent', 'charter'] as const)('is nothing without the %s', (which) => {
    fs.rmSync(path.join(tmp, FILES[which]));
    expect(roleFilesOf(tmp, DEPTS, 'mkt')).toBeNull();
  });

  it.skipIf(process.platform === 'win32').each(['agent', 'charter'] as const)('refuses a link as the %s', (which) => {
    write('elsewhere.md');
    fs.rmSync(path.join(tmp, FILES[which]));
    fs.symlinkSync(path.join(tmp, 'elsewhere.md'), path.join(tmp, FILES[which]));
    expect(roleFilesOf(tmp, DEPTS, 'mkt')).toBeNull();
  });

  it('refuses a file over the cap', () => {
    write(FILES.charter, 'x'.repeat(256 * 1024 + 1));
    expect(roleFilesOf(tmp, DEPTS, 'mkt')).toBeNull();
  });

  it.each(['../x', 'a b', 'a\nb', 'a/b', '..', 'Mkt', 'a'.repeat(101)])('refuses the id %j, even with its files there', (id) => {
    try {
      write(path.join('departments', id, 'charter.md'));
    } catch {
      // a name the file system does not take
    }
    expect(roleFilesOf(tmp, [{ id, agent: 'mia' }], id)).toBeNull();
  });

  it.skipIf(process.platform === 'win32').each(['mia two.md', 'mia\nb.md', `${'m'.repeat(98)}.md`])('refuses the file name %j', (name) => {
    fs.rmSync(path.join(tmp, FILES.agent));
    write(`.claude/agents/${name}`, '---\nname: mia\n---\n');
    expect(roleFilesOf(tmp, DEPTS, 'mkt')).toBeNull();
  });

  it('is nothing for an owner that is no department of the list, such as the chief of staff', () => {
    write('departments/sales/charter.md');
    for (const owner of ['sales', 'cos', 'mia']) expect(roleFilesOf(tmp, DEPTS, owner)).toBeNull();
    expect(roleFilesOf(path.join(tmp, 'no-such'), DEPTS, 'mkt')).toBeNull();
  });
});
