import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { describe, expect, it } from 'vitest';
import { hideOpenPicture, pictureKey, pictureRefs, remarkPictures } from '../../src/shared/pictures';

const one = (text: string) => pictureRefs(text)[0];
const srcs = (text: string) => pictureRefs(text).map((r) => r.src);

describe('pictureRefs', () => {
  it('reads path, description and name', () => {
    expect(one('![Orders, 120 to 310](pictures/orders.svg "Orders by month")')).toEqual({
      n: 1,
      src: 'pictures/orders.svg',
      alt: 'Orders, 120 to 310',
      title: 'Orders by month',
      name: 'Orders by month',
      block: true,
      number: null,
    });
    expect(one('![](pictures/open_circle-v2.png)').name).toBe('Open circle v2');
    expect(one('![](<my%20shapes.svg>)').name).toBe('My shapes');
  });

  it('takes spaces in angle brackets, %20, Windows paths and parentheses', () => {
    expect(srcs('![a](<my pictures/a b.png>)')).toEqual(['my pictures/a b.png']);
    expect(srcs('![a](my%20pictures/a.png)')).toEqual(['my%20pictures/a.png']);
    expect(srcs('![a](C:\\Users\\x\\a.png)')).toEqual(['C:\\Users\\x\\a.png']);
    expect(srcs('![a](c:/Users/x/a.png)')).toEqual(['c:/Users/x/a.png']);
    expect(srcs('![a](<C:\\My Files\\a.png>)')).toEqual(['C:\\My Files\\a.png']);
    expect(srcs('![a](shots/logo (v2).png)')).toEqual([]); // a space needs angle brackets
    expect(srcs('![a](shots/logo(v2).png)')).toEqual(['shots/logo(v2).png']);
    expect(one('![a](C:\\x\\team-logo.png)').name).toBe('Team logo');
  });

  it('leaves out web and other schemes, reference images and code', () => {
    const text = [
      '![a](https://example.com/a.png)',
      '![a](http://example.com/a.png)',
      '![a](data:image/png;base64,AA)',
      '![a](file:///tmp/a.png)',
      '![a](coa:picture/a.png)',
      '![a](//example.com/a.png)',
      '![a][ref]',
      '`![a](a.png)`',
      '```\n![a](b.png)\n```',
      '    ![a](c.png)',
      '<img src="d.png">',
      '[ref]: e.png',
    ].join('\n\n');
    expect(pictureRefs(text)).toEqual([]);
  });

  it('knows a picture that stands alone from one inside other text', () => {
    const block = (text: string) => pictureRefs(text).map((r) => r.block);
    expect(block('![a](a.png)\n![b](b.png)  \n![c](c.png)')).toEqual([true, true, true]);
    expect(block('- ![a](a.png)\n- see ![b](b.png)')).toEqual([true, false]);
    expect(block('> ![a](a.png)')).toEqual([true]);
    expect(block('See ![a](a.png) here')).toEqual([false]);
    expect(block('# ![a](a.png)')).toEqual([false]);
    expect(block('| x |\n|---|\n| ![a](a.png) |')).toEqual([false]);
    expect(block('![a](a.png) ![w](https://example.com/w.png)')).toEqual([false]);
  });

  it('numbers the pictures that stand alone, across the answer, only with two or more', () => {
    const refs = pictureRefs('![a](a.png)\n![b](b.png)\n\nText with ![c](c.png).\n\n![d](d.png)');
    expect(refs.map((r) => [r.n, r.number])).toEqual([
      [1, 1],
      [2, 2],
      [3, null],
      [4, 3],
    ]);
    expect(pictureRefs('![a](a.png)\n\nText ![c](c.png)').map((r) => r.number)).toEqual([null, null]);
  });

  it('counts identical references once and follows the order in which they stand alone', () => {
    const refs = pictureRefs('See ![b](b.png).\n\n![a](a.png)\n\n![b](b.png)\n\n![a](a.png)\n\n![a](a.png "Other")');
    expect(refs.map((r) => [r.src, r.title, r.block, r.number])).toEqual([
      ['b.png', '', true, 2],
      ['a.png', '', true, 1],
      ['a.png', 'Other', true, 3],
    ]);
  });

  it('stops at 12', () => {
    const text = Array.from({ length: 15 }, (_, i) => `![p](p${i}.png)`).join('\n');
    expect(pictureRefs(text)).toHaveLength(12);
    expect(render(text)).toBe(`<group 12></group>\n<p><img src="p12.png" alt="p"/><img src="p13.png" alt="p"/><img src="p14.png" alt="p"/></p>`);
  });
});

function render(text: string): string {
  const components = {
    'picture-group': ({ refkeys }: { refkeys: string }) => createElement('group', { n: (JSON.parse(refkeys) as string[]).length }),
    'picture-link': ({ refkey, children }: { refkey: string; children?: unknown }) => createElement('pic', { 'data-src': (JSON.parse(refkey) as string[])[0] }, children as string),
  };
  return renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm, remarkPictures], components: components as never }, text))
    .replace(/<group n="(\d+)">/g, '<group $1>')
    .replace(/\n?(<group \d+><\/group>)\n?(?=<\/li>)/g, '$1');
}

describe('remarkPictures', () => {
  it('makes one group of pictures on consecutive lines, and of paragraphs with nothing between', () => {
    expect(render('![a](a.png)\n![b](b.png)\n![c](c.png)')).toBe('<group 3></group>');
    expect(render('![a](a.png)\n\n![b](b.png)\n\n\n![c](c.png)')).toBe('<group 3></group>');
    expect(render('![a](a.png)\n\nThen\n\n![b](b.png)')).toBe('<group 1></group>\n<p>Then</p>\n<group 1></group>');
    expect(render('![a](a.png)\n![a](a.png)')).toBe('<group 1></group>');
  });

  it('groups inside a list item and a quote, each on its own', () => {
    expect(render('- ![a](a.png)\n- ![b](b.png)')).toBe('<ul>\n<li><group 1></group></li>\n<li><group 1></group></li>\n</ul>');
    expect(render('> ![a](a.png)\n> ![b](b.png)')).toBe('<blockquote>\n<group 2></group>\n</blockquote>');
  });

  it('turns a picture inside other text into a link with its name', () => {
    expect(render('See ![x](logo-new.png) here')).toBe('<p>See <pic data-src="logo-new.png">Logo new</pic> here</p>');
    expect(render('| h |\n|---|\n| ![x](a.png "A") |')).toContain('<td><pic data-src="a.png">A</pic></td>');
    expect(render('## ![x](a.png)')).toBe('<h2><pic data-src="a.png">A</pic></h2>');
  });

  it('leaves web pictures, code and a picture used as a link as they are', () => {
    expect(render('![w](https://example.com/w.png)')).toBe('<p><img src="https://example.com/w.png" alt="w"/></p>');
    expect(render('`![a](a.png)`')).toBe('<p><code>![a](a.png)</code></p>');
    expect(render('[![a](a.png)](https://example.com)')).toBe('<p><a href="https://example.com"><img src="a.png" alt="a"/></a></p>');
  });

  it('does not count a picture inside a link: no number, no place, tree and references agree', () => {
    const text = ['[![a](a.png)](https://example.com)', '![b](b.png)\n![c](c.png)', '[![d](d.png)][r]', '[r]: https://example.com'].join('\n\n');
    expect(pictureRefs(text).map((r) => [r.n, r.number, r.src])).toEqual([[1, 1, 'b.png'], [2, 2, 'c.png']]);
    expect(render(text)).toContain('<group 2></group>');
    const many = [...Array.from({ length: 12 }, (_, i) => `[![l](l${i}.png)](https://example.com)`), '![z](z.png)'].join(' ');
    expect(pictureRefs(many).map((r) => [r.n, r.src])).toEqual([[1, 'z.png']]);
    // The same picture outside the link is one.
    expect(pictureRefs('[![a](a.png)](https://example.com)\n\n![a](a.png)')).toMatchObject([{ n: 1, block: true }]);
  });

  it('gives the key of a reference', () => {
    expect(pictureKey({ src: 'a.png', alt: 'x', title: '' })).not.toBe(pictureKey({ src: 'a.png', alt: '', title: 'x' }));
  });
});

describe('hideOpenPicture', () => {
  const full = [
    '![Orders, 120 [in July]](pictures/orders.svg "Orders (by month)")',
    "![a](<my pictures/a b.png> 'A name')",
    '![a](shots/logo(v2).png)',
    '![a](C:\\Users\\x\\a.png (Name))',
    '![two\nlines](a.png\n"Name")',
  ];

  it('shows nothing of a reference until it is complete, character by character', () => {
    for (const ref of full) {
      for (const before of ['', 'Here it is:\n\n', 'Look ', '- one\n- ', '| h |\n|---|\n| ', 'Done.\n![b](b.png)\n']) {
        for (let i = 1; i < ref.length; i++) expect(hideOpenPicture(before + ref.slice(0, i)), before + ref.slice(0, i)).toBe(before);
        expect(hideOpenPicture(before + ref)).toBe(before + ref);
      }
    }
  });

  it('leaves what is no image', () => {
    for (const text of ['Wow! Great', '![a] is not', '![a][', '![a](two words', '![a](a.png) done', 'a != b', '\\![a](a', '![a](a.png "t" x', 'hello [link](a']) {
      expect(hideOpenPicture(text), text).toBe(text);
    }
  });

  it('never cuts inside code or across a blank line', () => {
    for (const text of ['`![a](` here', 'Type `![a](x` now', '```\n![a](', '```md\ntext\n\n![a](x', '~~~\n![', '> ```\n> ![a](', '![a](\n\nNext', '![a\n\nmore']) {
      expect(hideOpenPicture(text), text).toBe(text);
    }
    expect(hideOpenPicture('```\ncode\n```\n![a](x')).toBe('```\ncode\n```\n');
  });
});

describe('a Windows path', () => {
  const temp = 'C:\\Users\\x\\AppData\\Local\\Temp\\claude\\-home-me-hq\\s\\scratchpad\\a.png';
  const cases: Array<[string, string]> = [
    [temp, temp],
    ['C:\\x\\.claude\\a.png', 'C:\\x\\.claude\\a.png'],
    ['C:\\x\\_x\\a.png', 'C:\\x\\_x\\a.png'],
    ['<C:\\My Files\\-x\\.y z\\a.png>', 'C:\\My Files\\-x\\.y z\\a.png'],
    ['C:\\x\\a\\(1\\).png', 'C:\\x\\a(1).png'],
    ['C:\\\\Users\\\\x\\\\.claude\\\\a.png', 'C:\\Users\\x\\.claude\\a.png'],
    ['C:\\x\\..\\a.png', 'C:\\x\\..\\a.png'],
    // Not a drive and a backslash: the escapes are read as before.
    ['shots\\-a\\_b.png', 'shots-a_b.png'],
    ['/home/x/\\.claude/a\\_b.png', '/home/x/.claude/a_b.png'],
    ['C:/x/\\-a.png', 'C:/x/-a.png'],
  ];

  it('keeps its backslashes', () => {
    for (const [written, src] of cases) expect(srcs(`![a](${written})`), written).toEqual([src]);
  });

  it('has the same key where the chat renders it', () => {
    for (const [written] of cases) {
      const text = `See ![a](${written}) here`;
      const refs = pictureRefs(text);
      for (const plugin of [remarkPictures, [remarkPictures, { refs }]]) {
        let key = '';
        const components = {
          'picture-link': ({ refkey }: { refkey: string }) => {
            key = refkey;
            return null;
          },
        };
        renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm, plugin as never], components: components as never }, text));
        expect(key, written).toBe(pictureKey(refs[0]));
      }
    }
  });
});

describe('remarkPictures with the list of the whole answer', () => {
  it('numbers and limits a part by that list', () => {
    const part = '![b](b.png)\n\n![over](over.png)';
    const refs = pictureRefs('![a](a.png)\n\n![b](b.png)');
    const tree = unified().use(remarkParse).use(remarkGfm).parse(part) as unknown as { children: Array<{ type: string; data?: { hProperties?: Record<string, string> } }> };
    remarkPictures({ refs })(tree);
    expect(tree.children.map((c) => c.type)).toEqual(['picture-group', 'paragraph']);
    expect(JSON.parse(tree.children[0].data!.hProperties!.refkeys)).toEqual([pictureKey(refs[1])]);
  });
});
