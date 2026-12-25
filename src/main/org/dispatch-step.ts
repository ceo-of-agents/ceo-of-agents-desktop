// What a sub-agent is doing now, from one of its tool calls: a short plain line, never the call's input. A command is never
// shown: it is not a description, it has folder paths and it can hold a password. Pure.
import { describeTool } from '../claude/activity';

/** The longest description of a command that is used. */
const MAX_SAID = 80;
const SHELLS = new Set(['Bash', 'PowerShell']);

const NOT_PLAIN: readonly RegExp[] = [
  /[/\\~=]/, // a path, a web address or a value
  /\bwww\.|\blocalhost\b|\b\d{1,3}(\.\d{1,3}){3}\b|\b[\p{L}\d-]+\.(com|org|net|io|dev|ai|app|co|it|uk|de|fr|es|eu|us|gov|edu|info|me|sh|cloud|xyz)\b/iu,
  /["`“”„«»]/, // a quoted text
  // A pair of single quotes; an apostrophe inside or at the end of a word is not one.
  /(?<![\p{L}\p{N}])['‘](?=\S).*?\S['’](?![\p{L}\p{N}])/u,
];

/** The line for a tool call: for a shell command the description that came with it, when it is plain; else the app's own words. */
export function stepText(name: string, input: unknown): string {
  if (SHELLS.has(name)) {
    const raw = (input as { description?: unknown } | null)?.description;
    const said = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
    if (said && said.length <= MAX_SAID && !NOT_PLAIN.some((r) => r.test(said))) return said;
  }
  return describeTool(name, input);
}
