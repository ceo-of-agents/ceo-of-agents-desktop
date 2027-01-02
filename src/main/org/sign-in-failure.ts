// Why `claude mcp login` failed, from what it printed. The output holds the sign-in address, so none of it is ever shown,
// logged or stored: only the kind leaves this module.

export type SignInFailure = 'refused' | 'unreachable' | 'busy' | 'timeout' | 'unsupported' | 'unknownName' | 'notInteractive' | 'other';

/** Terminal escapes: hyperlinks and titles (OSC), colours and cursor moves (CSI), and the two-character ones. */
// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b\][\s\S]*?(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-_]/g;

export const plainOutput = (output: string): string => output.replace(ESCAPES, '');

const KINDS: ReadonlyArray<[SignInFailure, RegExp]> = [
  ['notInteractive', /isn't an interactive terminal/i],
  ['unknownName', /No MCP server named/i],
  ['busy', /callback port \d+ is already in use/i],
  ['refused', /access_denied/i],
  ['unsupported', /Dynamic Client Registration rejected|does not support dynamic client registration/i],
  ['unreachable', /ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|Unable to connect|fetch failed/i],
];

/** `error` is the runner's: only its `timeout` counts (its other messages repeat the output). */
export function signInFailure(output: string, error: string | null): SignInFailure {
  if (error === 'timeout') return 'timeout';
  const text = plainOutput(output);
  return KINDS.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other';
}

/** False where the same step would only fail again. */
export const canRetry = (kind: SignInFailure): boolean => kind !== 'notInteractive' && kind !== 'unsupported' && kind !== 'unknownName';
