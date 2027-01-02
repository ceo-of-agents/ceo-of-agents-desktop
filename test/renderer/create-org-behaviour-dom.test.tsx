// @vitest-environment jsdom
// What the design system's done and asking screens must not change: "Bring your skills" only on a complete setup, the wizard's last
// message as Markdown, and Stop while the wizard asks a question.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoneView } from '../../src/renderer/create-org/ResultViews';
import { RunView } from '../../src/renderer/create-org/RunView';
import { EMPTY_FACTS, type SetupFacts } from '../../src/shared/setup';
import { t } from '../../src/shared/strings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const noop = () => undefined;
const complete: SetupFacts = { ...EMPTY_FACTS, orgYaml: true, pluginEnabled: true, commit: 'abc1234', orgName: 'Acme', cosName: 'Ada' };
const doneView = (facts: SetupFacts, message: string | null, withSkills: boolean) => (
  <DoneView
    name="Acme"
    cosName="Ada"
    folder="/x"
    facts={facts}
    todoCount={2}
    message={message}
    error={null}
    opening={false}
    onOpen={noop}
    onSend={noop} onInstallPlugin={async () => ({ ok: true })}
    skills={withSkills ? { data: { items: [], reload: noop } as never, onNotify: noop as never, beforeConnect: async () => true } : undefined}
  />
);

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  (window as unknown as { coa: object }).coa = {};
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const hiddenSkills = () => host.querySelector('.ds-wizard-done__skills') === null;

describe('create-org done and asking behaviour', () => {
  it('Bring your skills is hidden while the setup is incomplete and when no skills are given, shown otherwise', () => {
    act(() => root.render(doneView({ ...complete, commit: null }, 'Shall I commit?', true)));
    expect(hiddenSkills()).toBe(true);
    act(() => root.render(doneView({ ...complete, pluginEnabled: false }, null, true)));
    expect(hiddenSkills()).toBe(true);
    act(() => root.render(doneView(complete, null, false)));
    expect(hiddenSkills()).toBe(true);
    act(() => root.render(doneView(complete, null, true)));
    expect(hiddenSkills()).toBe(false);
    expect(host.textContent).toContain(t('createOrg.done.skills.heading'));
  });

  it('the last message of a complete setup is in the details and rendered as Markdown', () => {
    act(() => root.render(doneView(complete, 'All **done**\n\n- one\n- two', true)));
    const details = host.querySelector('details');
    expect(details?.textContent).toContain(t('createOrg.details'));
    expect(details?.querySelector('strong')?.textContent).toBe('done');
    expect(details?.querySelectorAll('li')).toHaveLength(2);
  });

  it('while the wizard asks, Stop is there and asks to stop', () => {
    const onStop = vi.fn();
    act(() => root.render(<RunView name="Acme" phase="asking" startedAt={Date.now()} facts={EMPTY_FACTS} thread={undefined} message="Which name?" permissions={[]} onSend={noop} onStop={onStop} />));
    const stop = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === t('createOrg.stop'));
    expect(stop).toBeTruthy();
    expect(stop?.className).not.toContain('ds-button--primary');
    act(() => stop?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
