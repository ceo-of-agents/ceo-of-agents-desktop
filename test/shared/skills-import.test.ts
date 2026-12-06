import { describe, expect, it } from 'vitest';
import { accountChecks } from '../../src/shared/skills-edit';
import { accountProblems, filterDiscover, githubZipUrl, isFetchableUrl, isPublicHost, parseImportLink } from '../../src/shared/skills-import';

describe('parseImportLink', () => {
  it('reads a GitHub repository, with .git and a trailing slash', () => {
    for (const u of ['https://github.com/acme/tools', 'https://github.com/acme/tools/', 'https://github.com/acme/tools.git', 'https://www.github.com/acme/tools?tab=readme#top']) {
      expect(parseImportLink(u)).toEqual({ kind: 'github', owner: 'acme', repo: 'tools', url: 'https://github.com/acme/tools', candidates: [{ ref: 'HEAD', subpath: '' }] });
    }
  });
  it('reads a tree link into every way the branch and the path can split', () => {
    const r = parseImportLink('https://github.com/acme/tools/tree/feature/x/skills/pdf');
    expect(r).toMatchObject({ kind: 'github', url: 'https://github.com/acme/tools/tree/feature/x/skills/pdf' });
    expect(r).toHaveProperty('candidates', [
      { ref: 'feature', subpath: 'x/skills/pdf' },
      { ref: 'feature/x', subpath: 'skills/pdf' },
      { ref: 'feature/x/skills', subpath: 'pdf' },
    ]);
    expect(parseImportLink('https://github.com/acme/tools/tree/main')).toHaveProperty('candidates', [{ ref: 'main', subpath: '' }]);
  });
  it('reads a .zip or .skill file link on any public https host', () => {
    expect(parseImportLink('https://example.com/files/brand.zip')).toEqual({ kind: 'archive', url: 'https://example.com/files/brand.zip' });
    expect(parseImportLink('https://example.com/a/b.SKILL?v=2#x')).toEqual({ kind: 'archive', url: 'https://example.com/a/b.SKILL?v=2' });
    expect(parseImportLink('https://github.com/acme/tools/archive/refs/heads/main.zip')).toMatchObject({ kind: 'archive' });
  });
  it('refuses http, other schemes, credentials, addresses, this computer and pages that are not archives', () => {
    expect(parseImportLink('http://example.com/a.zip')).toEqual({ error: 'notHttps' });
    expect(parseImportLink('ftp://example.com/a.zip')).toEqual({ error: 'notALink' });
    expect(parseImportLink('file:///etc/passwd')).toEqual({ error: 'notALink' });
    expect(parseImportLink('https://user:pw@example.com/a.zip')).toEqual({ error: 'notALink' });
    expect(parseImportLink('https://127.0.0.1/a.zip')).toEqual({ error: 'badHost' });
    expect(parseImportLink('https://[::1]/a.zip')).toEqual({ error: 'badHost' });
    expect(parseImportLink('https://localhost/a.zip')).toEqual({ error: 'badHost' });
    expect(parseImportLink('https://example.com:8443/a.zip')).toEqual({ error: 'badHost' });
    expect(parseImportLink('https://example.com/readme.html')).toEqual({ error: 'unsupported' });
    expect(parseImportLink('https://github.com/acme')).toEqual({ error: 'unsupported' });
    expect(parseImportLink('https://github.com/acme/tools/issues/3')).toEqual({ error: 'unsupported' });
    expect(parseImportLink('https://github.com/acme/tools/tree/main/%2E%2E%2Fx')).toEqual({ error: 'unsupported' });
    for (const bad of ['', '   ', 'not a link', 'x'.repeat(3000)]) expect(parseImportLink(bad)).toEqual({ error: 'notALink' });
    expect(parseImportLink(undefined as unknown as string)).toEqual({ error: 'notALink' });
  });
  it('builds the codeload address of a ref', () => {
    expect(githubZipUrl('acme', 'tools', 'HEAD')).toBe('https://codeload.github.com/acme/tools/zip/HEAD');
    expect(githubZipUrl('acme', 'tools', 'feature/x y')).toBe('https://codeload.github.com/acme/tools/zip/feature/x%20y');
  });
  it('builds the codeload zip addresses for a repo link and a tree link', () => {
    const urls = (link: string): string[] => {
      const r = parseImportLink(link);
      if (!('kind' in r) || r.kind !== 'github') throw new Error('not github');
      return r.candidates.map((c) => githubZipUrl(r.owner, r.repo, c.ref));
    };
    expect(urls('https://github.com/acme/tools')).toEqual(['https://codeload.github.com/acme/tools/zip/HEAD']);
    expect(urls('https://github.com/acme/tools/tree/main/skills/a')).toEqual(['https://codeload.github.com/acme/tools/zip/main', 'https://codeload.github.com/acme/tools/zip/main/skills', 'https://codeload.github.com/acme/tools/zip/main/skills/a']);
  });
  it('knows a fetchable host', () => {
    expect(isPublicHost('raw.githubusercontent.com')).toBe(true);
    for (const h of ['localhost', 'a.local', '10.0.0.1', '::1', 'intranet', 'x.internal']) expect(isPublicHost(h)).toBe(false);
    expect(isFetchableUrl(new URL('https://codeload.github.com/a/b/zip/HEAD'))).toBe(true);
    expect(isFetchableUrl(new URL('http://codeload.github.com/a'))).toBe(false);
  });
});

describe('accountProblems', () => {
  const fm = { name: 'brand-review', description: 'Review brand work' };
  it('has none for a skill that meets the account rules', () => {
    expect(accountProblems({ ...fm, license: 'MIT', metadata: { a: 1 }, 'allowed-tools': 'Read' }, 'brand-review', 'Review brand work')).toEqual([]);
  });
  it('flags the name, a long description and keys outside the accepted ones', () => {
    expect(accountProblems(fm, 'claude-helper', 'x')).toEqual(['name']);
    expect(accountProblems(fm, 'my-anthropic-skill', 'x')).toEqual(['name']);
    expect(accountProblems(fm, 'Bad_Name', 'x')).toEqual(['name']);
    expect(accountProblems(fm, 'a'.repeat(65), 'x')).toEqual(['name']);
    expect(accountProblems(fm, 'ok', 'd'.repeat(201))).toEqual(['description']);
    expect(accountProblems(fm, 'ok', 'd'.repeat(200))).toEqual([]);
    expect(accountProblems({ ...fm, 'argument-hint': 'x', when_to_use: 'y' }, 'ok', 'x')).toEqual(['keys']);
    expect(accountProblems({ ...fm, 'disable-model-invocation': true }, 'Claude', 'd'.repeat(300))).toEqual(['name', 'description', 'keys']);
  });
  it('flags an empty description, since the account requires one', () => {
    expect(accountProblems(fm, 'ok', '')).toEqual(['description']);
  });
  it('flags a name that is not kebab case', () => {
    for (const n of ['-a', 'a--b', 'a-']) expect(accountProblems(fm, n, 'x')).toEqual(['name']);
  });
  it('agrees with accountChecks', () => {
    const cases: Array<[Record<string, unknown>, string, string]> = [
      [fm, 'claude-helper', 'x'],
      [fm, 'ok', 'd'.repeat(201)],
      [{ ...fm, extra: 1 }, 'ok', 'x'],
      [fm, 'ok', ''],
      [fm, 'brand-review', 'Review brand work'],
    ];
    for (const [f, n, d] of cases) {
      const fromChecks = accountChecks({ ...f, name: n, description: d }, n).map((p) => (p.key.includes('.name') ? 'name' : p.key.includes('.description') ? 'description' : 'keys'));
      expect(accountProblems(f, n, d)).toEqual([...new Set(fromChecks)]);
    }
  });
});

describe('filterDiscover', () => {
  const rows = [
    { name: 'pdf-tools', description: 'Fill and read PDF forms', directory: 'acme-market' },
    { name: 'brand-review', description: 'Review a draft against brand rules', directory: 'acme-market' },
    { name: 'release-notes', description: 'Plain release notes', directory: 'other/skills' },
  ];
  it('keeps everything for an empty query', () => {
    expect(filterDiscover(rows, '')).toHaveLength(3);
    expect(filterDiscover(rows, '   ')).toHaveLength(3);
  });
  it('needs every word, in the name, the description or the directory, in any case', () => {
    expect(filterDiscover(rows, 'PDF').map((r) => r.name)).toEqual(['pdf-tools']);
    expect(filterDiscover(rows, 'brand rules').map((r) => r.name)).toEqual(['brand-review']);
    expect(filterDiscover(rows, 'other release').map((r) => r.name)).toEqual(['release-notes']);
    expect(filterDiscover(rows, 'acme-market').map((r) => r.name)).toEqual(['pdf-tools', 'brand-review']);
    expect(filterDiscover(rows, 'pdf nothing')).toEqual([]);
  });
});
