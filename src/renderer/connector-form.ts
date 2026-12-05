// The "Add a connector" form as text fields, and its conversion to a spec (checked by the same rules main uses).
import { validateSpec, type Validated } from '../shared/connector-spec';
import type { ConnectorSpec } from '../shared/types';

export interface ConnectorForm {
  name: string;
  transport: ConnectorSpec['transport'];
  command: string;
  args: string;
  env: string;
  url: string;
  headers: string;
}

export const emptyConnectorForm = (): ConnectorForm => ({ name: '', transport: 'stdio', command: '', args: '', env: '', url: '', headers: '' });

/** Non-empty lines, as typed apart from the line breaks (an argument keeps its spaces). */
const lines = (text: string): string[] => text.split(/\r?\n/).filter((l) => l.trim() !== '');

/** A text field of `KEY<sep>value` lines to pairs; a line without the separator gets an empty key, which the validator rejects. */
function pairs(text: string, sep: string): Array<[string, string]> {
  return lines(text).map((l) => {
    const i = l.indexOf(sep);
    return i < 0 ? ['', l] : [l.slice(0, i).trim(), l.slice(i + 1).replace(/^ /, '')];
  });
}

export function formToSpec(f: ConnectorForm): Validated {
  const name = f.name.trim();
  if (f.transport === 'stdio') {
    return validateSpec({
      name,
      transport: 'stdio',
      command: f.command,
      args: lines(f.args),
      env: pairs(f.env, '=').map(([key, value]) => ({ key, value })),
    });
  }
  return validateSpec({
    name,
    transport: f.transport,
    url: f.url.trim(),
    headers: pairs(f.headers, ':').map(([hn, value]) => ({ name: hn, value })),
  });
}
