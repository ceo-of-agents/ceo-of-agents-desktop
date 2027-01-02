// @vitest-environment jsdom
// "Try again" through the whole view: after a failed setup, from the folder step, and left while it runs.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateOrgView } from '../../src/renderer/CreateOrgView';
import { EMPTY_FACTS, type SetupRetry, type SetupStart } from '../../src/shared/setup';
import { t } from '../../src/shared/strings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The questions are answered already: only the way through them matters here.
vi.mock('../../src/renderer/create-org-logic', async (original) => {
  const real = await original<typeof import('../../src/renderer/create-org-logic')>();
  return { ...real, emptyDraft: () => ({ ...real.emptyDraft(), existing: 'fresh', mode: 'express' }) };
});
vi.mock('../../src/renderer/create-org-express', async (original) => ({
  ...(await original<object>()),
  validateFlowStep: () => ({}),
  firstInvalidExpress: () => null,
  toExpressAnswers: () => ({}),
}));
vi.mock('../../src/renderer/create-org/CreateOrgStep', () => ({ CreateOrgStep: () => null }));
vi.mock('../../src/renderer/setup-plugin-check', () => ({ readSetupDataWithInstall: async () => ({ data: { pluginVersion: '1', catalog: [], gates: [], tiers: ['opus'] } }) }));
vi.mock('../../src/renderer/logic', async (original) => ({ ...(await original<object>()), blocksNewOrg: () => false }));

let host: HTMLDivElement;
let root: Root;
let emit: (e: unknown) => void;
let startResult: SetupStart;
let retryResults: Array<(r: SetupRetry) => void>;
const noop = () => undefined;
const stopSetup = vi.fn(async () => undefined);
const retrySetup = vi.fn(() => new Promise<SetupRetry>((r) => retryResults.push(r)));
const getSetupThread = vi.fn(async () => null);

const button = (label: string) => Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
const click = (label: string) => act(async () => void button(label)!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
const text = () => document.body.textContent ?? '';

async function toFolderStep() {
  await act(async () => root.render(<CreateOrgView open onClose={noop} onFinished={noop} signIn={{ running: false } as never} />));
  for (let i = 0; i < 12 && !button(t('createOrg.folderButton')); i++) {
    const next = Array.from(document.body.querySelectorAll('button')).find((b) => b.classList.contains('ds-button--primary'))!;
    await act(async () => void next.click());
  }
  await click(t('createOrg.folderButton'));
  await click(t('createOrg.create'));
}
/** The run `r1` ends with an error; `hqReady`: it left an org behind. */
const fail = (hqReady = false) => act(async () => emit({ type: 'setup-state', runId: 'r1', busy: false, exited: true, hqReady, facts: { ...EMPTY_FACTS }, answersFile: '/tmp/a.yaml', error: 'It broke.' }));
const answer = (r: SetupRetry) => act(async () => retryResults.shift()!(r));

beforeEach(() => {
  startResult = { runId: 'r1' };
  retryResults = [];
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop });
  (window as unknown as { coa: object }).coa = {
    checkPrereqs: async () => ({ signedIn: true }),
    onEvent: (fn: (e: unknown) => void) => ((emit = fn), noop),
    pickSetupFolder: async () => ({ path: '/x/new-org', ok: true, entries: [] }),
    startSetup: async () => startResult,
    getSetupThread,
    getSetupState: async () => null,
    retrySetup,
    stopSetup,
  };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('Try again after a failed setup', () => {
  it('starts again and says where the files went', async () => {
    await toFolderStep();
    await fail();
    await click(t('createOrg.tryAgain'));
    await answer({ runId: 'r2', movedTo: ['/x/new-org (unfinished)'] });
    expect(text()).toContain(t('createOrg.moved', { path: '/x/new-org (unfinished)' }));
    expect(text()).not.toContain('It broke.');
    expect(getSetupThread).toHaveBeenLastCalledWith('r2');
  });

  it('shows why it could not, with another folder only for a folder problem', async () => {
    await toFolderStep();
    await fail();
    await click(t('createOrg.tryAgain'));
    await answer({ error: 'Sign in first.', movedTo: [] });
    expect(document.querySelector('.co-fix [role="alert"]')?.textContent).toContain('Sign in first.');
    expect(button(t('createOrg.chooseOther'))).toBeUndefined();
    await click(t('createOrg.tryAgain'));
    await answer({ error: 'Not movable.', aboutFolder: true, movedTo: [] });
    expect(button(t('createOrg.chooseOther'))).toBeTruthy();
  });

  it('Back while it runs stops it, and its answer does not bring the run back', async () => {
    await toFolderStep();
    await fail();
    await click(t('createOrg.tryAgain'));
    await click(t('createOrg.backToSummary'));
    expect(stopSetup).toHaveBeenCalledWith('r1');
    await answer({ runId: 'r2', movedTo: [] });
    expect(getSetupThread).not.toHaveBeenCalledWith('r2');
    expect(button(t('createOrg.backToSummary'))).toBeUndefined();
  });

  it('asks before moving an org that was made', async () => {
    await toFolderStep();
    await fail(true);
    await click(t('createOrg.tryAgain'));
    expect(text()).toContain(t('createOrg.retryText'));
    expect(retrySetup).not.toHaveBeenCalled();
    await click(t('createOrg.retryKeep'));
    expect(retrySetup).not.toHaveBeenCalled();
  });

  it('is offered on the folder step when that folder holds an unfinished setup', async () => {
    startResult = { error: 'This folder is not empty.', retry: { runId: 'r0', usable: false } };
    await toFolderStep();
    await click(t('createOrg.tryAgain'));
    expect(retrySetup).toHaveBeenCalledWith('r0', {});
    await answer({ runId: 'r2', movedTo: ['/x/old'] });
    expect(getSetupThread).toHaveBeenLastCalledWith('r2');
  });
});
