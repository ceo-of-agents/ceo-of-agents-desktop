// @vitest-environment jsdom
// The live switch: a memoized component and the Markdown copy button re-render in place when the interface language changes,
// and a component's own state (a typed draft) survives.
import { act, createElement, memo, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerUiLocale, setUiLanguage, t } from '../../src/shared/strings';
import { useUiLanguage } from '../../src/renderer/ui-language';
import { Markdown } from '../../src/renderer/Markdown';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let off: () => void;
beforeEach(() => {
  off = registerUiLocale('pt', { 'language.name': 'Português', 'settings.language': 'Idioma', 'copy.code': 'Copiar código' });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  act(() => setUiLanguage('en'));
  off();
});

const Label = memo(function Label() {
  useUiLanguage();
  return createElement('span', { id: 'label' }, t('settings.language'));
});

describe('switching the language without a remount', () => {
  it('re-renders a memoized component and keeps the state of its parent', () => {
    function Parent() {
      const [draft, setDraft] = useState('');
      return createElement('div', null, createElement('input', { id: 'draft', value: draft, onChange: (e: { target: { value: string } }) => setDraft(e.target.value) }), createElement(Label));
    }
    act(() => root.render(createElement(Parent)));
    const input = host.querySelector('#draft') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    act(() => {
      setter?.call(input, 'typed text');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('#label')?.textContent).toBe('Language');
    act(() => setUiLanguage('pt'));
    expect(host.querySelector('#label')?.textContent).toBe('Idioma');
    expect(host.querySelector('#draft')).toBe(input);
    expect((host.querySelector('#draft') as HTMLInputElement).value).toBe('typed text');
  });
  it('re-renders the memoized Markdown (a code block copy button label)', () => {
    act(() => root.render(createElement(Markdown, { text: '```\ncode\n```' })));
    expect(host.querySelector('button')?.getAttribute('aria-label')).toBe('Copy code');
    act(() => setUiLanguage('pt'));
    expect(host.querySelector('button')?.getAttribute('aria-label')).toBe('Copiar código');
  });
});
