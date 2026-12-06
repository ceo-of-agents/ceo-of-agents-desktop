import { describe, expect, it } from 'vitest';
import { createHttpsFetcher, hopRequestOptions, type HopFn, type HopResult } from '../../src/main/skills/download';

const OPTS = { maxBytes: 1000, timeoutMs: 5000 };
const body = (s: string): HopResult => ({ kind: 'response', status: 200, bytes: Buffer.from(s) });
const redirect = (location?: string, status = 302): HopResult => ({ kind: 'response', status, location });

function setup(table: Record<string, string[]>, replies: HopResult[]) {
  const hops: Array<{ url: string; address: string; family: number }> = [];
  let i = 0;
  const hop: HopFn = async (u, pinned) => {
    hops.push({ url: u.toString(), address: pinned.address, family: pinned.family });
    return replies[Math.min(i++, replies.length - 1)];
  };
  const resolve = async (host: string) => {
    const a = table[host];
    if (!a) throw new Error('ENOTFOUND');
    return a.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
  return { hops, fetch: createHttpsFetcher({ resolve, hop }) };
}

describe('createHttpsFetcher', () => {
  it('refuses a host that resolves to loopback without connecting', async () => {
    const s = setup({ 'evil.example': ['127.0.0.1'] }, [body('x')]);
    expect(await s.fetch('https://evil.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'badHost' });
    expect(s.hops).toHaveLength(0);
  });
  it('refuses mixed answers without connecting', async () => {
    const s = setup({ 'mix.example': ['8.8.8.8', '10.0.0.5'] }, [body('x')]);
    expect(await s.fetch('https://mix.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'badHost' });
    expect(s.hops).toHaveLength(0);
  });
  it('connects to the pinned first answer with the original URL', async () => {
    const s = setup({ 'good.example': ['8.8.4.4', '8.8.8.8'] }, [body('hello')]);
    const r = await s.fetch('https://good.example/a.zip?x=1', OPTS);
    expect(r).toEqual({ ok: true, status: 200, bytes: Buffer.from('hello'), url: 'https://good.example/a.zip?x=1' });
    expect(s.hops).toEqual([{ url: 'https://good.example/a.zip?x=1', address: '8.8.4.4', family: 4 }]);
  });
  it('checks a redirect target before connecting to it', async () => {
    const s = setup({ 'good.example': ['8.8.8.8'], 'inner.example': ['10.0.0.5'] }, [redirect('https://inner.example/x')]);
    expect(await s.fetch('https://good.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'badHost' });
    expect(s.hops).toHaveLength(1);
  });
  it('follows a redirect to another public host', async () => {
    const s = setup({ 'good.example': ['8.8.8.8'], 'cdn.example': ['1.1.1.1'] }, [redirect('/next'), redirect('https://cdn.example/f'), body('z')]);
    const r = await s.fetch('https://good.example/a.zip', OPTS);
    expect(r).toMatchObject({ ok: true, url: 'https://cdn.example/f' });
    expect(s.hops.map((h) => h.address)).toEqual(['8.8.8.8', '8.8.8.8', '1.1.1.1']);
  });
  it('refuses a redirect to http and to an IP literal', async () => {
    let s = setup({ 'good.example': ['8.8.8.8'] }, [redirect('http://good.example/x')]);
    expect(await s.fetch('https://good.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'notHttps' });
    s = setup({ 'good.example': ['8.8.8.8'] }, [redirect('https://8.8.8.8/x')]);
    expect(await s.fetch('https://good.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'badHost' });
    expect(s.hops).toHaveLength(1);
  });
  it('gives up after more than 4 redirects', async () => {
    const s = setup({ 'good.example': ['8.8.8.8'] }, [redirect('/again')]);
    expect(await s.fetch('https://good.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'redirect' });
    expect(s.hops).toHaveLength(5);
  });
  it('fails a redirect without a location', async () => {
    const s = setup({ 'good.example': ['8.8.8.8'] }, [redirect(undefined)]);
    expect(await s.fetch('https://good.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'redirect' });
  });
  it('maps a resolve error to network', async () => {
    const s = setup({}, [body('x')]);
    expect(await s.fetch('https://nowhere.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'network' });
    expect(s.hops).toHaveLength(0);
  });
  it('keeps the existing URL checks', async () => {
    const s = setup({}, [body('x')]);
    expect(await s.fetch('http://good.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'notHttps' });
    expect(await s.fetch('https://127.0.0.1/a.zip', OPTS)).toEqual({ ok: false, reason: 'badHost' });
    expect(await s.fetch('https://user:pw@good.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'badHost' });
    expect(await s.fetch('not a url', OPTS)).toEqual({ ok: false, reason: 'network' });
  });
  it('passes tooLarge, notFound and badStatus through', async () => {
    const t = { 'good.example': ['8.8.8.8'] };
    expect(await setup(t, [{ kind: 'tooLarge' }]).fetch('https://good.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'tooLarge' });
    expect(await setup(t, [redirect(undefined, 404)]).fetch('https://good.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'notFound', status: 404 });
    expect(await setup(t, [redirect(undefined, 410)]).fetch('https://good.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'notFound', status: 410 });
    expect(await setup(t, [redirect(undefined, 500)]).fetch('https://good.example/a.zip', OPTS)).toEqual({ ok: false, reason: 'badStatus', status: 500 });
  });
});

describe('hopRequestOptions', () => {
  it('keeps the host name, pins the lookup and does not weaken certificate checks', async () => {
    const ctl = new AbortController();
    const o = hopRequestOptions(new URL('https://good.example/a/b.zip?q=1'), { address: '8.8.8.8', family: 4 }, ctl.signal);
    expect(o.hostname).toBe('good.example');
    expect(o.port).toBe(443);
    expect(o.path).toBe('/a/b.zip?q=1');
    expect(o.method).toBe('GET');
    expect(o.agent).toBe(false);
    expect(o.signal).toBe(ctl.signal);
    expect('rejectUnauthorized' in o).toBe(false);
    expect('servername' in o).toBe(false);
    expect(o.headers).toEqual({ 'user-agent': 'ceo-of-agents-desktop', accept: '*/*', 'accept-encoding': 'identity' });
    const lookup = o.lookup as unknown as (h: string, opts: object, cb: (...a: unknown[]) => void) => void;
    let got: unknown[] = [];
    lookup('good.example', { all: true }, (...a) => (got = a));
    expect(got).toEqual([null, [{ address: '8.8.8.8', family: 4 }]]);
  });
});
