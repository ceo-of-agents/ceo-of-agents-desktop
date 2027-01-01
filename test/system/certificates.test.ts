// Downloads on networks with their own certificate: the computer's certificates are trusted, and a refusal says why.
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { certificateList, readSmall } from '../../src/main/system/verified-download';

afterEach(() => vi.restoreAllMocks());

/** Every request fails with this error; the options it was made with are kept. */
function refused(error: Error): Array<{ ca?: string[] }> {
  const asked: Array<{ ca?: string[] }> = [];
  vi.spyOn(https, 'request').mockImplementation(((_url: URL, options: { ca?: string[] }) => {
    asked.push(options);
    const req = Object.assign(new EventEmitter(), { end: () => void queueMicrotask(() => req.emit('error', error)) });
    return req;
  }) as unknown as typeof https.request);
  return asked;
}

const read = () => readSmall('https://downloads.claude.ai/x', { hosts: ['downloads.claude.ai'], signal: new AbortController().signal, maxBytes: 10 });

describe('certificates', () => {
  it("reads Node's and the computer's once, and falls back to the default when it cannot", () => {
    const list = vi.fn((type: string) => [type]);
    const get = certificateList(list);
    expect(list).not.toHaveBeenCalled();
    expect(get()).toEqual(['default', 'system']);
    expect(get()).toEqual(['default', 'system']);
    expect(list).toHaveBeenCalledTimes(2);
    const broken = certificateList(() => {
      throw new Error('no store');
    });
    expect(broken()).toBeUndefined();
  });

  it.each([
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'SELF_SIGNED_CERT_IN_CHAIN',
    'DEPTH_ZERO_SELF_SIGNED_CERT',
    'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    'CERT_HAS_EXPIRED',
    'ERR_TLS_CERT_ALTNAME_INVALID',
  ])('%s is a certificate failure, with the code in the detail', async (code) => {
    const asked = refused(Object.assign(new Error('refused'), { code }));
    await expect(read()).rejects.toMatchObject({ code: 'certificate', message: `${code}: refused` });
    expect(asked[0].ca?.length).toBeGreaterThan(0);
  });

  it.each(['ENOTFOUND', 'ECONNRESET'])('%s stays "offline", with the code in the detail', async (code) => {
    refused(Object.assign(new Error('failed'), { code }));
    await expect(read()).rejects.toMatchObject({ code: 'offline', message: `${code}: failed` });
  });
});
