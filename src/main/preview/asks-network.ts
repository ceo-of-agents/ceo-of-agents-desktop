// Whether a page's HTML names something on the internet that it would load by itself. Its policy stops those inside the page, so the app
// never hears of them: this only feeds the notice and protects nothing. One pass over the text, and no expression that can back up.

const REMOTE = /^(?:https?:)?\/\//i;
/** Bounded repeats: a run of spaces costs no more than its length. */
const CSS_REMOTE = /(?:url\(|@import\s{1,16}(?:url\()?)\s{0,16}["']?\s{0,16}(?:https?:)?\/\//i;

const isSpace = (c: string): boolean => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';
const isLetter = (c: string): boolean => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');

/** The start of an attribute's value, past its spaces. */
function head(text: string, from: number, to: number): string {
  let at = from;
  while (at < to && isSpace(text[at])) at++;
  return text.slice(at, Math.min(to, at + 64));
}

export function asksNetwork(html: Buffer): boolean {
  const s = html.toString('utf8');
  const end = s.length;
  let i = 0;
  while ((i = s.indexOf('<', i)) >= 0) {
    if (s.startsWith('<!--', i)) {
      const close = s.indexOf('-->', i + 4);
      if (close < 0) return false;
      i = close + 3;
      continue;
    }
    if (!isLetter(s[i + 1] ?? '')) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < end && !isSpace(s[j]) && s[j] !== '>' && s[j] !== '/') j++;
    const tag = s.slice(i + 1, Math.min(j, i + 17)).toLowerCase();
    let href = '';
    let rel = '';
    while (j < end && s[j] !== '>') {
      if (isSpace(s[j]) || s[j] === '/') {
        j++;
        continue;
      }
      const start = j++;
      while (j < end && !isSpace(s[j]) && s[j] !== '=' && s[j] !== '>' && s[j] !== '/') j++;
      const name = s.slice(start, Math.min(j, start + 17)).toLowerCase();
      while (j < end && isSpace(s[j])) j++;
      if (s[j] !== '=') continue;
      j++;
      while (j < end && isSpace(s[j])) j++;
      let from = j;
      let to: number;
      if (s[j] === '"' || s[j] === "'") {
        from = j + 1;
        const close = s.indexOf(s[j], from);
        to = close < 0 ? end : close;
        j = close < 0 ? end : close + 1;
      } else {
        while (j < end && !isSpace(s[j]) && s[j] !== '>') j++;
        to = j;
      }
      if ((name === 'src' || name === 'srcset') && REMOTE.test(head(s, from, to))) return true;
      if (tag === 'link' && name === 'href') href = head(s, from, to);
      if (tag === 'link' && name === 'rel') rel = head(s, from, to).toLowerCase();
    }
    if (tag === 'link' && /stylesheet|preload/.test(rel) && REMOTE.test(href)) return true;
    i = j;
    if (tag === 'style' || tag === 'script' || tag === 'textarea' || tag === 'title') {
      // Their text holds no tags.
      const closing = new RegExp(`</${tag}`, 'gi');
      closing.lastIndex = i;
      const found = closing.exec(s);
      const stop = found ? found.index : end;
      if (tag === 'style' && CSS_REMOTE.test(s.slice(i, stop))) return true;
      i = stop;
    }
  }
  return false;
}
