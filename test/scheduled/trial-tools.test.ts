// Which tools of the chosen connectors a trial may run. All data is invented.
import { describe, expect, it } from 'vitest';
import { serverPrefixes, trialTools } from '../../src/main/scheduled/trial-tools';

const URL_ = 'https://notes.invalid/mcp';
const NOTES = { uuid: '11111111-2222-3333-4444-555555555555', name: 'Notes', url: URL_ };
const reads = (name: string, annotations: unknown = { readOnly: true }) => ({ name, annotations });
const server = (more: object = {}) => ({
  name: 'claude.ai Notes',
  status: 'connected',
  config: { type: 'claudeai-proxy', url: URL_, id: 'mcpsrv_notes1' },
  scope: 'claudeai',
  source: 'claudeai',
  tools: [reads('ro_true'), reads('ro_false', {}), reads('ro_destr', { readOnly: true, destructive: true })],
  ...more,
});
const of = (servers: unknown[], connectors = [NOTES]) => trialTools({ mcpServers: servers }, connectors);
const READY = { state: 'ready', tools: [{ name: 'mcp__claude_ai_Notes__ro_true', server: 'claude.ai Notes' }], silent: [] };
const SILENT = { state: 'ready', tools: [], silent: ['Notes'] };

describe('trialTools', () => {
  it('allows only what says it only reads and does not say it destroys', () => {
    expect(of([server()])).toEqual(READY);
  });

  it.each<[string, unknown]>([
    ['nothing', {}],
    ['no annotations', undefined],
    ['read-only as a text', { readOnly: 'true' }],
    ['destructive as a text', { readOnly: true, destructive: 'false' }],
    ['destructive as null', { readOnly: true, destructive: null }],
    ['only not destructive', { destructive: false }],
  ])('refuses a tool that says %s', (_name, annotations) => {
    expect(of([server({ tools: [{ name: 'a', annotations }] })])).toEqual(SILENT);
  });

  it('takes a plain no to destructive', () => {
    expect(of([server({ tools: [reads('ro_true', { readOnly: true, destructive: false })] })])).toEqual(READY);
  });

  it('finds a connector by its address, whatever its name and a trailing slash', () => {
    expect(of([server({ name: 'claude.ai Old name' })], [{ ...NOTES, url: `${URL_}/` }])).toEqual({
      state: 'ready',
      tools: [{ name: 'mcp__claude_ai_Old_name__ro_true', server: 'claude.ai Old name' }],
      silent: [],
    });
  });

  it('finds it by name only when no address is given at all', () => {
    expect(of([server({ config: undefined })])).toEqual(READY);
    const other = server({ name: 'claude.ai Mail', config: { url: 'https://mail.invalid/mcp' } });
    expect(of([server({ config: undefined }), other])).toEqual({ state: 'missing' });
    expect(of([server({ config: undefined, status: 'pending' }), other])).toEqual({ state: 'waiting' });
  });

  it.each<[string, unknown[]]>([
    ['another address under its name', [server({ config: { url: 'https://else.invalid/mcp' } })]],
    ['two entries at its address', [server(), server({ name: 'claude.ai Notes 2' })]],
    ['a server that needs signing in', [server({ status: 'needs-auth', tools: undefined })]],
    ['a failed server', [server({ status: 'failed' })]],
    ['another server with the same tool names', [server(), server({ name: 'claude ai Notes', scope: 'user', source: 'user', config: {} })]],
  ])('is missing with %s', (_name, servers) => {
    expect(of(servers)).toEqual({ state: 'missing' });
  });

  it.each<[string, unknown[]]>([
    ['not there yet', []],
    ['only from another source', [server({ scope: 'user', source: 'user' })]],
    ['pending', [server({ status: 'pending', tools: undefined })]],
    ['connected with no list of tools yet', [server({ tools: undefined })]],
  ])('waits for one %s', (_name, servers) => {
    expect(of(servers)).toEqual({ state: 'waiting' });
  });

  it('is missing rather than waiting when one of two will not be there', () => {
    expect(of([server({ status: 'failed' })], [{ uuid: '22222222-2222-3333-4444-555555555555', name: 'Mail', url: 'https://mail.invalid/mcp' }, NOTES])).toEqual({ state: 'missing' });
    expect(of([server()], [{ uuid: '22222222-2222-3333-4444-555555555555', name: 'Mail', url: 'https://mail.invalid/mcp' }, NOTES])).toEqual({ state: 'waiting' });
  });

  it('allows neither of two tools with the same full name', () => {
    expect(of([server({ tools: [reads('a.b'), reads('a_b', {})] })])).toEqual(SILENT);
  });

  it('names the connector with no reading tool beside one with', () => {
    const mail = server({ name: 'claude.ai Mail', config: { url: 'https://mail.invalid/mcp' }, tools: [reads('send', {})] });
    expect(of([server(), mail], [NOTES, { uuid: '22222222-2222-3333-4444-555555555555', name: 'Mail', url: 'https://mail.invalid/mcp' }])).toEqual({ ...READY, silent: ['Mail'] });
  });

  it('takes anything unexpected as not there yet, and knows each server by its tools', () => {
    for (const status of [null, 'x', {}, { mcpServers: 3 }, { mcpServers: [null, {}] }]) expect(trialTools(status, [NOTES])).toEqual({ state: 'waiting' });
    expect([...serverPrefixes({ mcpServers: [server()] })]).toEqual([['mcp__claude_ai_Notes__', 'claude.ai Notes']]);
  });
});
