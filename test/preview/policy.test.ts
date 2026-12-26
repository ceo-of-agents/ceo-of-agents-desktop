import { describe, expect, it } from 'vitest';
import { assetType, contentSecurityPolicy, pathNames, refusedName, requestAllowed, responseHeaders } from '../../src/main/preview/policy';

describe('pathNames', () => {
  it('reads plain and percent-encoded names', () => {
    expect(pathNames('/page.html', 'darwin')).toEqual(['page.html']);
    expect(pathNames('/sub/my%20chart.png', 'darwin')).toEqual(['sub', 'my chart.png']);
  });

  it.each([
    '/..', '/../x.js', '/a/../x.js', '/%2e%2e/x.js', '/%2E%2E%2Fx.js', '/..%2fx.js', '/..%5cx.js', '/a%2Fb.js', '/a\\b.js', '/a%5Cb.js',
    '/%252e%252e%252fx.js', '/x%00.js', '/x%0a.js', '/.hidden.js', '/%2ehidden.js', '/sub/.git/x.js', '/', '//x.js', '/sub//x.js', '/sub/',
    '/%2F%2Fetc%2Fhosts', '/./x.js', '/a:b.js', '/x%E0%A4%A.js', 'x.js',
  ])('refuses %s', (p) => {
    expect(pathNames(p, 'darwin')).toBeNull();
    expect(pathNames(p, 'win32')).toBeNull();
  });

  it('refuses the other names of a file on Windows', () => {
    for (const name of ['data.json::$DATA', 'x.js.', 'x.js ', 'con', 'NUL.js', 'com1.png', 'LONGSE~1.JSO', 'C:x.js']) {
      expect(refusedName(name, 'win32'), name).toBe(true);
    }
    expect(refusedName('a~b.png', 'win32')).toBe(false);
    expect(refusedName('notes~1.png', 'darwin')).toBe(false);
  });
});

describe('assetType', () => {
  it('knows only what a page shows', () => {
    for (const ext of ['css', 'js', 'mjs', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'ico', 'woff', 'woff2', 'ttf', 'otf', 'mp3', 'wav', 'mp4', 'webm']) {
      expect(assetType(`a.${ext.toUpperCase()}`), ext).not.toBeNull();
    }
    for (const name of ['a.json', 'a.md', 'a.html', 'a.htm', 'a.xhtml', 'a.txt', 'a.yaml', 'a.pdf', 'a.wasm', 'js', 'a.']) expect(assetType(name), name).toBeNull();
  });
});

describe('headers', () => {
  it('the policy is exactly this', () => {
    expect(contentSecurityPolicy('h')).toBe(
      "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' coa-preview://h; style-src 'unsafe-inline' coa-preview://h; " +
        "img-src coa-preview://h data: blob:; font-src coa-preview://h data:; media-src coa-preview://h data: blob:; connect-src 'none'; " +
        "frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'; " +
        "frame-ancestors 'none'; webrtc 'block'",
    );
  });

  it('every answer carries the fixed headers', () => {
    expect(responseHeaders('h')).toEqual({
      'Content-Security-Policy': contentSecurityPolicy('h'),
      'Cache-Control': 'no-store',
      'Permissions-Policy': 'picture-in-picture=()',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-DNS-Prefetch-Control': 'off',
    });
  });

  it('lets an opaque origin read fonts and scripts only', () => {
    for (const type of ['font/woff2', 'text/javascript; charset=utf-8']) expect(responseHeaders('h', type)['Access-Control-Allow-Origin']).toBe('*');
    for (const type of ['image/png', 'text/css; charset=utf-8', 'text/html; charset=utf-8']) {
      expect(responseHeaders('h', type)).not.toHaveProperty('Access-Control-Allow-Origin');
    }
  });
});

describe('requestAllowed', () => {
  it('lets through the page own origin and what it made itself', () => {
    for (const url of ['coa-preview://h/a.png', 'data:image/png;base64,AA', 'blob:null/1', 'blob:coa-preview://h/1']) expect(requestAllowed(url, 'h'), url).toBe(true);
    for (const url of ['coa-preview://other/a.png', 'coa-preview://h.evil/a', 'http://127.0.0.1/', 'https://a.test/', 'ws://a.test/', 'file:///etc/hosts', 'blob:https://a.test/1']) {
      expect(requestAllowed(url, 'h'), url).toBe(false);
    }
  });
});
