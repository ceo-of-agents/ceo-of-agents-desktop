import { describe, expect, it } from 'vitest';
import { BREW_CASK_URL, findLatest, NATIVE_RELEASES_URL, NPM_DIST_TAGS_URL, WINGET_VERSIONS_URL, type Fetcher, type LatestQuery } from '../../src/main/system/claude-latest';

const serve = (body: string, status = 200) => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ url, headers: init.headers });
    return new Response(body, { status });
  };
  return { fetcher, calls };
};
const native: LatestQuery = { method: 'native', channel: 'latest' };
const ask = (q: LatestQuery, body: string, extra: { packaged?: boolean; env?: NodeJS.ProcessEnv; maxBytes?: number; status?: number } = {}) => {
  const s = serve(body, extra.status);
  return findLatest(q, { fetcher: s.fetcher, packaged: extra.packaged ?? true, env: extra.env ?? {}, maxBytes: extra.maxBytes }).then((r) => ({ r, calls: s.calls }));
};

describe('findLatest', () => {
  it('native: plain text of the channel', async () => {
    const { r, calls } = await ask({ method: 'native', channel: 'stable' }, '2.1.352\n');
    expect(r).toEqual({ ok: true, version: '2.1.352' });
    expect(calls[0].url).toBe(`${NATIVE_RELEASES_URL}/stable`);
    expect(calls[0].headers['User-Agent']).toBe('version-check');
  });

  it('npm: the dist-tag of the channel', async () => {
    const body = '{"stable":"2.1.352","latest":"2.1.356"}';
    expect((await ask({ method: 'npm', channel: 'stable' }, body)).r).toEqual({ ok: true, version: '2.1.352' });
    const { r, calls } = await ask({ method: 'npm', channel: 'latest' }, body);
    expect(r).toEqual({ ok: true, version: '2.1.356' });
    expect(calls[0].url).toBe(NPM_DIST_TAGS_URL);
  });

  it('Homebrew: the installed cask, whatever the channel', async () => {
    const a = await ask({ method: 'brew', channel: 'stable', cask: 'claude-code@latest' }, '{"version":"2.1.356"}');
    expect(a.r).toEqual({ ok: true, version: '2.1.356' });
    expect(a.calls[0].url).toBe(`${BREW_CASK_URL}/claude-code@latest.json`);
    const b = await ask({ method: 'brew', channel: 'latest', cask: 'claude-code' }, '{"version":"2.1.352"}');
    expect(b.calls[0].url).toBe(`${BREW_CASK_URL}/claude-code.json`);
  });

  it('WinGet: the highest version of the folder, compared as numbers', async () => {
    const list = ['2.1.98', '2.1.356', '2.1.99', '.validation', 'v9.9.9', '3.0.0-beta'].map((name) => ({ name }));
    const { r, calls } = await ask({ method: 'winget', channel: 'latest' }, JSON.stringify(list));
    expect(r).toEqual({ ok: true, version: '2.1.356' });
    expect(calls[0].url).toBe(WINGET_VERSIONS_URL);
  });

  it('WinGet: a listing GitHub may have cut is not trusted', async () => {
    const list = Array.from({ length: 1000 }, (_, i) => ({ name: `2.0.${i}` }));
    expect((await ask({ method: 'winget', channel: 'latest' }, JSON.stringify(list))).r).toEqual({ ok: false });
  });

  it.each([
    ['not a version', 'latest'],
    ['a suffix', '2.1.356-beta'],
    ['a page', '<html>2.1.356</html>'],
    ['nothing', ''],
  ])('refuses %s', async (_n, body) => {
    expect((await ask(native, body)).r).toEqual({ ok: false });
  });

  it('a bad status, bad JSON, a body over the cap and a throwing fetcher are all just not ok', async () => {
    expect((await ask(native, '2.1.356', { status: 500 })).r).toEqual({ ok: false });
    expect((await ask({ method: 'npm', channel: 'latest' }, '{')).r).toEqual({ ok: false });
    expect((await ask(native, '2.1.356', { maxBytes: 3 })).r).toEqual({ ok: false });
    const boom: Fetcher = () => Promise.reject(new Error('offline'));
    expect(await findLatest(native, { fetcher: boom, packaged: true })).toEqual({ ok: false });
  });

  it('gives up after the timeout, even on a fetcher that ignores the signal', async () => {
    const never: Fetcher = () => new Promise<Response>(() => undefined);
    expect(await findLatest(native, { fetcher: never, packaged: true, timeoutMs: 20 })).toEqual({ ok: false });
  });

  it('COA_CLAUDE_RELEASES_URL replaces the native base only in a development run', async () => {
    const env = { COA_CLAUDE_RELEASES_URL: 'http://127.0.0.1:9/r/' };
    expect((await ask(native, '2.1.356', { packaged: false, env })).calls[0].url).toBe('http://127.0.0.1:9/r/latest');
    expect((await ask(native, '2.1.356', { packaged: true, env })).calls[0].url).toBe(`${NATIVE_RELEASES_URL}/latest`);
  });
});
