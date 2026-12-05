import { describe, expect, it } from 'vitest';
import { emptyConnectorForm, formToSpec } from '../src/renderer/connector-form';

describe('formToSpec', () => {
  it('turns lines into args, env and headers', () => {
    const r = formToSpec({ ...emptyConnectorForm(), name: ' s ', command: 'node', args: 'a.js\n\n--flag', env: 'K=a=b\nL=' });
    expect(r).toEqual({ ok: true, spec: { name: 's', transport: 'stdio', command: 'node', args: ['a.js', '--flag'], env: [{ key: 'K', value: 'a=b' }, { key: 'L', value: '' }] } });
    const h = formToSpec({ ...emptyConnectorForm(), name: 's', transport: 'http', url: 'https://example.com/m', headers: 'Authorization: Bearer x:y' });
    expect(h).toEqual({ ok: true, spec: { name: 's', transport: 'http', url: 'https://example.com/m', headers: [{ name: 'Authorization', value: 'Bearer x:y' }] } });
  });
  it('rejects a line without its separator', () => {
    expect(formToSpec({ ...emptyConnectorForm(), name: 's', command: 'x', env: 'NOEQUALS' }).ok).toBe(false);
    expect(formToSpec({ ...emptyConnectorForm(), name: 's', transport: 'sse', url: 'https://example.com', headers: 'nocolon' }).ok).toBe(false);
  });
  it('rejects an empty name or command', () => {
    expect(formToSpec(emptyConnectorForm()).ok).toBe(false);
  });
});
