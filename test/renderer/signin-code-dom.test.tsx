// @vitest-environment jsdom
// A sign-in in progress on Get ready and in the requirements banner: the link, Cancel and the code field.
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrereqBanner } from '../../src/renderer/PrereqBanner';
import { Prereqs } from '../../src/renderer/Prereqs';
import en from '../../src/shared/strings/en.json';
import { t } from '../../src/shared/strings';
import type { PrereqStatus, SignInState } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const out: PrereqStatus = {
  claude: { found: true, path: '/c', version: '2.1.330', supported: true, range: '' },
  signedIn: false,
  git: { found: true, version: '2.45', devToolsMissing: false },
  plugin: null,
  checkedAt: 'now',
};
const URL = 'https://claude.com/cai/oauth/authorize?a=1';
const running: SignInState = { running: true, url: URL, error: null, codeReady: true };
const noop = () => undefined;

const submitSignInCode = vi.fn();
const cancelSignIn = vi.fn();
const openExternal = vi.fn();
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  for (const f of [submitSignInCode, cancelSignIn, openExternal]) f.mockReset().mockResolvedValue(undefined);
  const known: Record<string, unknown> = { submitSignInCode, cancelSignIn, openExternal };
  (window as unknown as { coa: unknown }).coa = new Proxy(known, { get: (o, k: string) => o[k] ?? (async () => null) });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = async (el: ReactElement) => {
  await act(async () => root.render(el));
};
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label);
const field = () => document.querySelector('input');
const type = async (value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field()!, value);
    field()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const places: [string, (signIn: SignInState) => ReactElement][] = [
  ['Get ready', (signIn) => <Prereqs orgId="A" prereq={out} signIn={signIn} pluginAction={null} onRecheck={noop} />],
  ['the banner', (signIn) => <PrereqBanner orgId="A" prereq={out} signIn={signIn} pluginAction={null} onRecheck={noop} />],
];

describe.each(places)('a sign-in in progress on %s', (_name, draw) => {
  it('says the page opened, links to it by name and can be cancelled', async () => {
    await render(draw(running));
    expect(document.body.textContent).toContain(t('prereq.signIn.link'));
    const link = document.querySelector(`a[href="${URL}"]`) as HTMLAnchorElement;
    expect(link.textContent).toContain(t('prereq.signIn.openPage'));
    expect(document.body.textContent).not.toContain(URL);
    expect(document.body.textContent).not.toMatch(/terminal/i);
    await act(async () => link.click());
    expect(openExternal).toHaveBeenCalledWith(URL);
    await act(async () => button(t('prereq.cancel'))!.click());
    expect(cancelSignIn).toHaveBeenCalledTimes(1);
  });
  it('shows the field only once the code can be taken', async () => {
    await render(draw({ ...running, codeReady: false }));
    expect(field()).toBeNull();
    await render(draw(running));
    const input = field()!;
    expect(document.querySelector(`label[for="${input.id}"]`)?.textContent).toBe(t('prereq.signIn.code'));
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(button(t('prereq.signIn.codeContinue'))?.type).toBe('submit');
  });
  it('sends what was pasted and clears the field once sent', async () => {
    await render(draw(running));
    await type('abc#def');
    await act(async () => field()!.form!.requestSubmit());
    expect(submitSignInCode).toHaveBeenCalledWith('abc#def');
    await render(draw({ ...running, codeStatus: 'sent' }));
    expect(field()!.value).toBe('');
    const busy = button(t('prereq.signIn.codeChecking'))!;
    expect(busy.getAttribute('aria-busy')).toBe('true');
    await act(async () => field()!.form!.requestSubmit());
    expect(submitSignInCode).toHaveBeenCalledTimes(1);
  });
  it('shows a badly shaped code as the field error and keeps the text', async () => {
    await render(draw(running));
    await type('abc');
    await render(draw({ ...running, codeStatus: 'badFormat' }));
    expect(field()!.getAttribute('aria-invalid')).toBe('true');
    expect(field()!.value).toBe('abc');
    expect(document.body.textContent).toContain(t('prereq.signIn.codeBad'));
  });
  it('shows why the sign-in failed', async () => {
    const error = t('signin.err.codeRefused', { retry: t('prereq.signIn.again') });
    await render(draw({ running: false, url: URL, error }));
    expect(document.body.textContent).toContain(error);
    expect(button(t('prereq.signIn.again'))).toBeTruthy();
    expect(field()).toBeNull();
  });
});

describe('sign-in texts', () => {
  it('send nobody to a terminal', () => {
    const texts = Object.entries(en as Record<string, string>).filter(([k]) => /^(prereq\.signIn|req\.signin|signin\.)/.test(k) && !k.startsWith('prereq.signIn.openTerminal'));
    expect(texts.length).toBeGreaterThan(10);
    expect(texts.filter(([, v]) => /terminal|command window|auth login/i.test(v))).toEqual([]);
  });
});
