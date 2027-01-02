// @vitest-environment jsdom
// Settings > Connectors after a failed sign-in: the plain message, "Try again" on the same button, claude.ai where asked.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsConnectors } from '../../src/renderer/SettingsConnectors';
import { fixForbiddenMessage, fixOrgYamlMessage } from '../../src/renderer/logic';
import { t } from '../../src/shared/strings';
import type { SectionProps } from '../../src/renderer/settings-logic';
import { CLAUDE_AI_CONNECTORS_URL } from '../../src/shared/connector-spec';
import type { ClaudeAiAddResult, ConnectorEditResult, ConnectorsInfo, LoadedConnector, LocalConnector } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const info = (loaded: LoadedConnector[], local: LocalConnector[]): ConnectorsInfo => ({
  departments: [], forbidden: [], forbiddenLocal: [], forbiddenProblems: [], forbiddenWarnings: [], available: [], notGrantable: [], local, error: null,
  session: { started: true, loaded, keptOut: [], claudeAiOff: false, claudeAiTurnedOff: [], forbiddenRules: [], mcpLocked: false },
});
const needsAuth: LoadedConnector = { name: 'api', status: 'needs-auth', source: 'local', chats: ['CoS'], block: null };

let host: HTMLDivElement;
let root: Root;
const openExternal = vi.fn(async () => undefined);
const mount = async (data: ConnectorsInfo, api: Record<string, unknown>) => {
  (window as unknown as { coa: unknown }).coa = { getConnectors: async () => data, onEvent: () => () => undefined, openExternal, ...api };
  await act(async () => root.render(<SettingsConnectors {...({ orgId: 'o1', orgName: 'Org', activeOrgId: 'o1', cosName: 'Ada' } as SectionProps)} />));
};
beforeEach(() => {
  openExternal.mockClear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const buttons = () => [...host.querySelectorAll('button')];
const named = (text: string) => buttons().filter((b) => b.textContent === text);
const click = (b: Element) => act(async () => (b as HTMLButtonElement).click());
const fail = (over: Partial<Extract<ConnectorEditResult, { ok: false }>> = {}): ConnectorEditResult => ({ ok: false, error: 'The sign-in did not finish.', retry: true, ...over });

describe('a connector of the chats', () => {
  it('shows the message and "Try again", which signs in again', async () => {
    const signInConnector = vi.fn(async () => fail());
    await mount(info([needsAuth], []), { signInConnector });
    await click(named('Sign in')[0]);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('The sign-in did not finish.');
    expect(named('Sign in')).toHaveLength(0);
    await click(named('Try again')[0]);
    expect(signInConnector).toHaveBeenCalledTimes(2);
  });
  it('where it cannot work from the app, offers claude.ai and no retry', async () => {
    await mount(info([needsAuth], []), { signInConnector: async () => fail({ retry: false, connectOnClaudeAi: true }) });
    await click(named('Sign in')[0]);
    expect(named('Sign in')).toHaveLength(0);
    expect(named('Try again')).toHaveLength(0);
    expect(host.textContent).not.toContain('This connector signs in on claude.ai.');
    await click(named('Connect on claude.ai')[0]);
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_CONNECTORS_URL);
  });
});

describe('a service of the catalog', () => {
  // The server was added although the sign-in failed: the row must not turn into "Connected".
  const added: LocalConnector[] = [{ name: 'linear', transport: 'http', target: 'https://mcp.linear.app/mcp' }];
  const row = () => [...host.querySelectorAll('li')].find((li) => li.textContent?.startsWith('Linear'))!;
  const start = async (result: ConnectorEditResult) => {
    const local: LocalConnector[] = [];
    const connectCatalog = vi.fn(async () => {
      local.push(...added);
      return result;
    });
    let push: (e: unknown) => void = () => undefined;
    await mount(info([], local), { connectCatalog, onEvent: (fn: (e: unknown) => void) => ((push = fn), () => undefined), getConnectors: async () => info([], [...local]) });
    await click(row().querySelector('button')!);
    await act(async () => push({ type: 'connectors', orgId: 'o1' }));
    return connectCatalog;
  };

  it('keeps a "Try again" button that connects again', async () => {
    const connectCatalog = await start(fail({ error: 'Linear was added, but it is not signed in yet.' }));
    expect(row().textContent).toContain('not signed in yet');
    const button = row().querySelector('button')!;
    expect(button.textContent).toBe('Try again');
    expect(button.getAttribute('aria-label')).toBe('Try again: connect Linear');
    await click(button);
    expect(connectCatalog).toHaveBeenCalledTimes(2);
  });
  it('offers claude.ai where the app cannot sign in', async () => {
    const connectCatalog = await start(fail({ retry: false, connectOnClaudeAi: true }));
    const button = row().querySelector('button')!;
    expect(button.textContent).toBe('Connect on claude.ai');
    await click(button);
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_CONNECTORS_URL);
    expect(connectCatalog).toHaveBeenCalledTimes(1);
  });
  it('disables the button where trying again cannot work', async () => {
    await start(fail({ retry: false }));
    expect(row().querySelector('button')!.disabled).toBe(true);
  });
});

describe('Claude Code stops the change', () => {
  it('missing: the row\'s message comes with "Install Claude Code", which installs it', async () => {
    const startPrereqFix = vi.fn(async () => undefined);
    await mount(info([], []), { startPrereqFix, connectCatalog: async () => ({ ok: false, error: 'Claude Code was not found on this computer.', claude: 'missing' }) });
    const row = [...host.querySelectorAll('li')].find((li) => li.textContent?.startsWith('Linear'))!;
    await click(row.querySelector('button')!);
    await click(named('Install Claude Code')[0]);
    expect(startPrereqFix).toHaveBeenCalledWith('claude');
  });
});

describe('"Add to claude.ai" refused', () => {
  const type = (field: HTMLInputElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const add = async (result: ClaudeAiAddResult) => {
    const addConnectorToClaudeAi = vi.fn(async () => result);
    await mount(info([], []), { addConnectorToClaudeAi });
    const form = named(t('settings.connectors.claudeAiAdd'))[0].closest('form')!;
    const [name, url] = form.querySelectorAll('input');
    await type(name, 'My Tool');
    await type(url, 'https://example.com/mcp');
    await click(named(t('settings.connectors.claudeAiAdd'))[0]);
    // The dialog's button, outside the section: the last one in the document.
    const confirm = [...document.querySelectorAll('button')].filter((b) => b.textContent === t('settings.connectors.claudeAiAdd.confirm'));
    await click(confirm[confirm.length - 1]);
    expect(addConnectorToClaudeAi).toHaveBeenCalled();
  };

  it('where only claude.ai can solve it: "Open claude.ai" goes there', async () => {
    await add({ ok: false, error: t('connector.err.webSecret'), connectOnClaudeAi: true });
    await click(named(t('settings.connectors.openClaudeAi'))[0]);
    expect(openExternal).toHaveBeenCalledWith(CLAUDE_AI_CONNECTORS_URL);
  });
  it('any other failure has no such button', async () => {
    await add({ ok: false, error: t('connector.err.webTimeout') });
    expect(named(t('settings.connectors.openClaudeAi'))).toHaveLength(0);
  });
});

describe('"Ask to fix it" for an org file', () => {
  const ask = vi.fn();
  const show = async (data: ConnectorsInfo) => {
    ask.mockClear();
    (window as unknown as { coa: unknown }).coa = { getConnectors: async () => data, onEvent: () => () => undefined };
    await act(async () => root.render(<SettingsConnectors {...({ orgId: 'o1', orgName: 'Org', activeOrgId: 'o1', cosName: 'Ada', onAskFix: ask } as unknown as SectionProps)} />));
    await click(named(t('settings.askFix', { cosName: 'Ada' }))[0]);
  };

  it('org.yaml that cannot be read', async () => {
    await show({ ...info([], []), error: 'bad line 3' });
    expect(ask).toHaveBeenCalledWith(fixOrgYamlMessage('bad line 3'));
  });
  it('a forbidden list with a problem', async () => {
    await show({ ...info([], []), forbiddenProblems: ['not a list', 'empty name'] });
    expect(ask).toHaveBeenCalledWith(fixForbiddenMessage(['not a list', 'empty name']));
  });
});
