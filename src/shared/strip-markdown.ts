// Markdown to plain text, for places that show an org's titles as plain words (main and renderer).
/** Longest input stripMarkdown looks at: keeps the regex work bounded on very long text. */
export const MAX_STRIP = 2000;

/** Plain text of a Markdown line, for tooltips and aria labels: markers removed, text kept. Whitespace collapsed to single spaces. */
export function stripMarkdown(text: string): string {
  return text
    .slice(0, MAX_STRIP)
    .replace(/^\s*```.*$/gm, '')
    .replace(/!\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/g, (_m, alt: string, src: string) => alt.trim() || src)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>+\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
    .replace(/\*(?=\S)([^*]*?\S)\*/g, '$1')
    .replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?!\w)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}
