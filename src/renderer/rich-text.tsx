import type { ReactNode } from 'react';
import { t } from '../shared/strings';
import type { StringKey } from '../shared/strings';

/**
 * `t()` with React nodes: the values named in `code` are drawn in `<code>`. The template is filled in one pass, so a value that
 * holds `{name}` or `$&` stays as written, and every value is text, never markup.
 */
export function richText(key: StringKey, vars: Record<string, string> = {}, code: readonly string[] = []): ReactNode {
  // With no values `t` leaves the placeholders in place; the odd items of the split are their names.
  return t(key)
    .split(/\{(\w+)\}/)
    .map((piece, i) => {
      if (i % 2 === 0) return piece;
      if (!Object.prototype.hasOwnProperty.call(vars, piece)) return `{${piece}}`;
      return code.includes(piece) ? <code key={i}>{vars[piece]}</code> : vars[piece];
    });
}
