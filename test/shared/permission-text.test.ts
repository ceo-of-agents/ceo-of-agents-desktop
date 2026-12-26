import { describe, expect, it } from 'vitest';
import { codeShown, commandParts } from '../../src/shared/permission-text';

const shown = (s: string) => codeShown(s).text;
const parts = (c: string) => commandParts(c, 'bash');

describe('codeShown', () => {
  it('keeps plain text, line breaks, tabs and markup as characters', () => {
    for (const s of ['a b\n\tc', 'a\r\nb', '<img src=x onerror=alert(1)>', '**not bold** `x` &amp;', 'café 日本語 🙂']) {
      expect(shown(s)).toBe(s.replace(/\r\n/g, '\n'));
    }
  });
  it('writes out every character that would not be seen', () => {
    const codes = [
      0x0d, 0x2028, 0x2029, 0xa0, 0x1680, 0x2000, 0x2005, 0x200a, 0x202f, 0x205f, 0x3000, 0x115f, 0x1160, 0x3164, 0xffa0, 0x2800, 0x34f, 0x17b4, 0x17b5,
      0x180b, 0x180f, 0x200b, 0x200c, 0x200d, 0x200e, 0x202e, 0x2066, 0xfeff, 0xfe00, 0xfe0f, 0xe0041, 0xe007f, 0xe0100, 0x1b, 0x00, 0xad,
    ];
    for (const code of codes) expect(shown(`rm${String.fromCodePoint(code)}x`)).toBe(`rm\\u{${code.toString(16)}}x`);
    expect(shown('a\ud800b')).toBe('a\\u{d800}b');
  });
  it('a lone CR shows, a CRLF is a line break', () => {
    expect(shown('a\rb\r\r\nc')).toBe('a\\u{d}b\\u{d}\nc');
  });
  it('emoji sequences and scripts keep their joiners, stacks and ASCII do not', () => {
    for (const s of ['👩\u200d💻', '👨\u200d👩\u200d👧', '❤\ufe0f', '❤\ufe0f\u200d🔥', '🏳\ufe0f\u200d🌈', '👍🏽', 'می\u200cخواهم', '葛\u{e0100}']) expect(shown(s)).toBe(s);
    expect(shown('rm\u200d')).toBe('rm\\u{200d}');
    expect(shown('é\u200d\u200d\u200d')).toBe('é\u200d\\u{200d}\\u{200d}');
    expect(shown('é\ufe0f\ufe0f')).toBe('é\ufe0f\\u{fe0f}');
    expect(shown('é\ufe0f\u200d\u200d')).toBe('é\ufe0f\u200d\\u{200d}');
    expect(shown('a\ufe0f\u200d')).toBe('a\\u{fe0f}\\u{200d}');
    expect(shown('\u200dx')).toBe('\\u{200d}x');
    expect(shown('\u00a0\u200d')).toBe('\\u{a0}\\u{200d}');
  });
  it('says when it cuts', () => {
    expect(codeShown('abc', 2)).toEqual({ text: 'ab', cut: true });
    expect(codeShown('x'.repeat(100_000)).cut).toBe(false);
    expect(codeShown('x'.repeat(100_001)).cut).toBe(true);
  });
});

describe('commandParts', () => {
  it('opens a new part with each sign', () => {
    expect(parts('git add docs/guide.md && git commit -m "Update the guide" && git push origin main')).toEqual([
      'git add docs/guide.md ',
      '&& git commit -m "Update the guide" ',
      '&& git push origin main',
    ]);
    expect(parts('a || b | c |& d ; e & f')).toEqual(['a ', '|| b ', '| c ', '|& d ', '; e ', '& f']);
    expect(parts('a&&b')).toEqual(['a', '&&b']);
    expect(parts('a ;; b ;& c ;;& d')).toEqual(['a ', ';; b ', ';& c ', ';;& d']);
    expect(parts('cd x && (a; b) && y')).toEqual(['cd x ', '&& (a; b) ', '&& y']);
    expect(parts('echo \\" && b')).toEqual(['echo \\" ', '&& b']);
    expect(parts("echo $$'a' && b")).toEqual(["echo $$'a' ", '&& b']);
    expect(parts('echo a#b && c')).toEqual(['echo a#b ', '&& c']);
    expect(parts('echo \\ # && c')).toEqual(['echo \\ # ', '&& c']);
    expect(parts('echo ${#x} && c')).toEqual(['echo ${#x} ', '&& c']);
  });
  it('leaves a sign that does not separate commands', () => {
    for (const c of [
      'echo "a && b"',
      "echo 'a; b'",
      'echo "$(echo "a && b")"',
      "echo $'it\\'s; fine'",
      'echo ${x:-a;b}',
      'echo `a && b`',
      'echo "`a | b`"',
      '[[ a && b ]]',
      '{ a; b; }',
      'cmd >&2 <&0',
      'cmd &> out',
      'cmd &>> out',
      'cmd >| out',
      'cmd 2>&1',
      'echo a\\;b',
      'echo a \\&\\& b',
      'ls # then && rm x',
      '& x',
      '; x',
    ]) expect(parts(c)).toEqual([c]);
    expect(parts('a 2>&1 | b # c | d')).toEqual(['a 2>&1 ', '| b # c | d']);
    expect(parts('a ; & b')).toEqual(['a ', '; & b']);
  });
  it('is as written when in doubt', () => {
    for (const c of [
      'a && b\nc',
      'a && b\r',
      'a && b\u2028c',
      'a && b\u2029c',
      'cat <<EOF && b',
      'cat <<<x && b',
      'a && "b',
      "a && 'b",
      'a && (b',
      'a && b)',
      'a && b]',
      'a && b}',
      'a && `b',
      'a && $(b # )',
      'a && ${b',
      'case x in y) a && b;; esac',
    ]) expect(parts(c)).toEqual([c]);
  });
  it('PowerShell: a backslash is not an escape, a backtick or anything odd means as written', () => {
    expect(commandParts('dir C:\\x\\; rm y', 'powershell')).toEqual(['dir C:\\x\\', '; rm y']);
    expect(commandParts('echo "a\\" ; b', 'powershell')).toEqual(['echo "a\\" ', '; b']);
    for (const c of ['a `; b ; c', 'a ; echo “x', 'a <# ; #> ; b', 'cmd --% a & b']) expect(commandParts(c, 'powershell')).toEqual([c]);
  });
  it('never changes a character', () => {
    const nasty = [
      '', ' ', '&&', ';;;', 'a &&', '|| a', 'a ||| b', 'a &&& b', 'a >>& b', 'a && b && "c && d" ; e', "$'\\''; x", '"\\\\"; x', 'x \\', '$', '$(', '${', 'a # "',
      'a;b;c;d', '  lead && trail  ', 'é && 👩\u200d💻 ; \u00a0 | x', '(((', ')))', '"`"', 'a<&-;b', 'a >& b | c',
    ];
    for (const c of nasty) for (const s of ['bash', 'powershell'] as const) expect(commandParts(c, s).join('')).toBe(c);
    const alphabet = ['a', ' ', '&', '|', ';', '"', "'", '`', '\\', '(', ')', '{', '}', '[', ']', '$', '#', '<', '>', '\n', 'é'];
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let k = 0; k < 3000; k++) {
      const c = Array.from({ length: next(14) }, () => alphabet[next(alphabet.length)]).join('');
      expect(commandParts(c, 'bash').join('')).toBe(c);
    }
  });
});
