/**
 * What a `result` marked as an error means. The mark (`is_error`) is not enough: Claude Code also sets it on a
 * `success` result whose text is the model's finished answer (its own schema: in auto mode, when some actions did not
 * run because they could not be checked). An API error comes with `success` too, so the text alone does not tell them
 * apart: it is also streamed as an assistant message, but a synthetic one.
 */
export interface MarkedResult {
  isError: boolean;
  text: string;
  subtype?: string;
  terminalReason?: string;
  apiErrorStatus?: number;
}

/**
 * - `ok`: not marked.
 * - `answered`: marked, but the turn ended with an answer. All of: subtype `success`, no `api_error_status`, no
 *   `terminal_reason` other than `completed`, and the result text is the end of what the model itself wrote (synthetic
 *   messages left out) and is not an "API Error" line. Anything not proved to be an answer is a failure.
 * - `error`: a failure whose text says what happened.
 * - `maxTurns`, `unfinished`: a failure with no error text to show (another subtype, or the text is the model's own).
 */
export type Outcome = 'ok' | 'answered' | 'error' | 'maxTurns' | 'unfinished';

export function outcomeOf(r: MarkedResult, modelText: readonly string[]): Outcome {
  if (!r.isError) return 'ok';
  if (r.subtype === 'error_max_turns') return 'maxTurns';
  if (r.subtype !== undefined) return 'unfinished';
  const text = r.text.trim();
  const fromModel = text !== '' && !/^API Error\b/i.test(text) && modelText.join('').trim().endsWith(text);
  if (!fromModel) return 'error';
  return r.apiErrorStatus === undefined && r.terminalReason === undefined ? 'answered' : 'unfinished';
}

/**
 * Claude Code's own words when it gives up because the context refills right after each compaction. The text can come as
 * the result, as a synthetic assistant message, or both (never as the model's own words: see the callers).
 */
export const isContextFullText = (text: string): boolean => /^\s*Autocompact is thrashing\b/i.test(text);

/**
 * A model call refused because this Claude Code is too old for the model, told from the failed result's own text: the
 * documented sentence or the API error code `claude_code_version_too_old` (never the model's own words: see the callers).
 * `had` is the version that failed and `required` the one asked for, when the text names them.
 */
export function modelNeedsNewer(text: string): { had?: string; required?: string } | null {
  const said = /\bClaude Code (\d+\.\d+\.\d+)\S* does not support this model; version (\d+\.\d+\.\d+)\S*? or newer is required\b/.exec(text);
  if (said) return { had: said[1], required: said[2] };
  return /\bclaude_code_version_too_old\b/.test(text) ? {} : null;
}

/** Claude Code's words when it is not signed in. Only for text of its own failure, never the model's words. */
export const SIGNED_OUT = /not (logged|signed) in|\/login\b|(please )?(log|sign) ?in (again|to)|authenticat|oauth token|invalid api key/i;

/** A model call that failed for want of a sign-in, told from the failed result: HTTP 401, or those words (other statuses are not a sign-in). */
export const isSignedOutFailure = (text: string, apiErrorStatus?: number): boolean =>
  apiErrorStatus === 401 || ((apiErrorStatus === undefined || apiErrorStatus === 403) && SIGNED_OUT.test(text.slice(0, 500)));
