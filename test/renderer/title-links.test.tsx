// @vitest-environment jsdom
// Title links the chief of staff writes in app sessions: `[Title](coa:item/<code>)` and `[Summary](coa:decision/<number>)`.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { coaUrlTransform, parseCoaHref } from '../../src/renderer/item-codes';
import { ItemCodeContext, Markdown } from '../../src/renderer/Markdown';
import { DecisionView } from '../../src/renderer/DecisionView';
import { WaitingItemCard } from '../../src/renderer/WaitingCard';
import type { CoaApi, WaitingItem } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('parseCoaHref', () => {
  it('reads an item link of this org, A, D and T', () => {
    for (const c of ['ACME-A2', 'ACME-D13', 'ACME-T4']) expect(parseCoaHref(`coa:item/${c}`, 'ACME')).toEqual({ kind: 'item', code: c });
  });
  it('reads a decision link with 1 to 6 digits, as written', () => {
    for (const n of ['2', '0002', '123456']) expect(parseCoaHref(`coa:decision/${n}`, 'ACME')).toEqual({ kind: 'decision', number: n });
  });
  it('rejects another prefix, another kind, bad values, extra parts and any other form', () => {
    const bad = [
      'coa:item/BOLT-A2', 'coa:item/ACME-X2', 'coa:item/acme-A2', 'coa:item/ACME-A', 'coa:item/ACME-A2x', 'coa:item/ACME-A2/', 'coa:item/ACME-A2?x=1', 'coa:item/', 'coa:item/ACME-A2 ',
      'coa:decision/', 'coa:decision/x', 'coa:decision/1234567', 'coa:decision/-1', 'coa:decision/2/3', 'coa:decision/ACME-D2', 'coa:decision/2.5',
      'coa:initiative/x', 'coa://item/ACME-A2', 'COA:item/ACME-A2', 'coa:ITEM/ACME-A2', 'https://example.com', 'javascript:alert(1)', '',
    ];
    for (const h of bad) expect(parseCoaHref(h, 'ACME'), h).toBeNull();
    for (const v of [undefined, null, 4, {}]) expect(parseCoaHref(v, 'ACME')).toBeNull();
    expect(parseCoaHref('coa:item/ACME-A2', '')).toBeNull();
  });
  it('takes the prefix literally', () => {
    expect(parseCoaHref('coa:item/A.B-A1', 'A.B')).not.toBeNull();
    expect(parseCoaHref('coa:item/AXB-A1', 'A.B')).toBeNull();
  });
});

describe('coaUrlTransform', () => {
  const tr = coaUrlTransform('ACME');
  it('keeps a valid coa href only for href', () => {
    expect(tr('coa:item/ACME-A2', 'href')).toBe('coa:item/ACME-A2');
    expect(tr('coa:decision/2', 'href')).toBe('coa:decision/2');
    expect(tr('coa:item/ACME-A2', 'src')).toBe('');
  });
  it('drops the rest with the default rules', () => {
    expect(tr('coa:item/BOLT-A2', 'href')).toBe('');
    expect(tr('coa:other', 'href')).toBe('');
    expect(tr('javascript:alert(1)', 'href')).toBe('');
    expect(tr('https://example.com/a', 'href')).toBe('https://example.com/a');
  });
});

let host: HTMLDivElement;
let root: Root;
const onOpen = vi.fn();
const onOpenDecision = vi.fn();
const openExternal = vi.fn();
const render = (el: React.ReactElement) => act(() => root.render(el));
const chat = (text: string, itemCodes = true, prefix = 'ACME') =>
  render(
    <ItemCodeContext.Provider value={{ prefix, onOpen, onOpenDecision }}>
      <Markdown text={text} itemCodes={itemCodes} />
    </ItemCodeContext.Provider>,
  );
const buttons = () => Array.from(host.querySelectorAll<HTMLButtonElement>('button'));
const click = (el: Element) => act(() => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));

beforeEach(() => {
  onOpen.mockReset();
  onOpenDecision.mockReset();
  openExternal.mockReset();
  (window as unknown as { coa: Partial<CoaApi> }).coa = { openExternal } as unknown as Partial<CoaApi>;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('title links in assistant messages', () => {
  it('an item link is a button named by its title; the code is not shown; a click opens that item', () => {
    chat('Please check [Merge the login fix](coa:item/ACME-A2) soon.');
    const [b] = buttons();
    expect(buttons()).toHaveLength(1);
    expect(b.textContent).toBe('Merge the login fix');
    expect(b.getAttribute('aria-label')).toBeNull();
    expect(b.getAttribute('title')).toBeNull();
    expect(host.textContent).toBe('Please check Merge the login fix soon.');
    expect(host.textContent).not.toContain('ACME-A2');
    expect(host.querySelector('a')).toBeNull();
    expect(b.type).toBe('button');
    click(b);
    expect(onOpen).toHaveBeenCalledWith('ACME-A2', 'Merge the login fix');
    expect(onOpenDecision).not.toHaveBeenCalled();
  });
  it('a decision link is a button with the summary; a click asks for that decision', () => {
    chat('See [Flat price for the beta](coa:decision/0002).');
    expect(buttons().map((b) => b.textContent)).toEqual(['Flat price for the beta']);
    expect(host.textContent).not.toContain('0002');
    click(buttons()[0]);
    expect(onOpenDecision).toHaveBeenCalledWith('0002', 'Flat price for the beta');
    expect(onOpen).not.toHaveBeenCalled();
  });
  it('a short decision number is passed as written (the main process pads it)', () => {
    chat('[Pick](coa:decision/2)');
    click(buttons()[0]);
    expect(onOpenDecision).toHaveBeenCalledWith('2', 'Pick');
  });
  it('A, D and T links of the org all work', () => {
    chat('[One](coa:item/ACME-A1) [Two](coa:item/ACME-D2) [Three](coa:item/ACME-T3)');
    buttons().forEach((b) => click(b));
    expect(onOpen.mock.calls.map((c) => c[0])).toEqual(['ACME-A1', 'ACME-D2', 'ACME-T3']);
  });
  it('anything else is plain text: no button, no link, the text stays', () => {
    const bad = ['coa:item/BOLT-A2', 'coa:item/ACME-X2', 'coa:item/acme-A2', 'coa:decision/abc', 'coa:decision/1234567', 'coa:initiative/x', 'coa:item/ACME-A2/extra', 'COA:item/ACME-A2'];
    for (const href of bad) {
      chat(`Look [Some title](${href}) here.`);
      expect(buttons(), href).toHaveLength(0);
      expect(host.querySelector('a'), href).toBeNull();
      expect(host.textContent, href).toBe('Look Some title here.');
    }
  });
  it('plain codes in older messages keep working as before', () => {
    render(
      <ItemCodeContext.Provider value={{ prefix: 'ACME', onOpen, onOpenDecision, titles: new Map([['ACME-A5', 'Launch the beta']]) }}>
        <Markdown text={'Old: ACME-A5 and `ACME-A5` and ACME-D6.'} itemCodes />
      </ItemCodeContext.Provider>,
    );
    expect(buttons().map((b) => b.textContent)).toEqual(['Launch the beta', 'Launch the beta']);
    expect(host.textContent).toBe('Old: Launch the beta and Launch the beta and an item.');
    expect(host.innerHTML).not.toMatch(/ACME-/);
    click(buttons()[0]);
    expect(onOpen).toHaveBeenCalledWith('ACME-A5', 'Launch the beta');
  });
  it('a bare code with no matching item shows a neutral word, no code, no button', () => {
    chat('Old: ACME-A5.');
    expect(buttons()).toHaveLength(0);
    expect(host.textContent).toBe('Old: an item.');
  });
  it('a title link with no text shows the item title, or a neutral word; no code in text, tooltip or label', () => {
    render(
      <ItemCodeContext.Provider value={{ prefix: 'ACME', onOpen, onOpenDecision, titles: new Map([['ACME-A5', 'Launch the beta']]) }}>
        <Markdown text={'[](coa:item/ACME-A5) [](coa:item/ACME-A9) [](coa:decision/0002)'} itemCodes />
      </ItemCodeContext.Provider>,
    );
    expect(buttons().map((b) => b.textContent)).toEqual(['Launch the beta', 'an item', 'a decision']);
    expect(host.innerHTML).not.toMatch(/ACME-|0002/);
  });
  it('an https link still opens in the browser, next to title links', () => {
    chat('[Docs](https://example.com/x) and [Item](coa:item/ACME-A1)');
    const a = host.querySelector('a')!;
    expect(a.textContent).toBe('Docs');
    click(a);
    expect(openExternal).toHaveBeenCalledWith('https://example.com/x');
    expect(buttons()).toHaveLength(1);
  });
  it('a title link has no clickable code inside its text (no nested button)', () => {
    chat('[Fix ACME-A2 now](coa:item/ACME-A1)');
    expect(buttons()).toHaveLength(1);
    expect(host.querySelectorAll('button button')).toHaveLength(0);
  });
  it('inline formatting in the title is kept', () => {
    chat('[Merge **the** fix](coa:item/ACME-A1)');
    expect(buttons()[0].querySelector('strong')?.textContent).toBe('the');
    click(buttons()[0]);
    expect(onOpen).toHaveBeenCalledWith('ACME-A1', 'Merge the fix');
  });
});

describe('title links are only for assistant text', () => {
  it('stay plain text without the itemCodes prop (user text, permission cards, tool output)', () => {
    chat('[Merge the login fix](coa:item/ACME-A2) and [Flat price](coa:decision/2)', false);
    expect(buttons()).toHaveLength(0);
    expect(host.querySelector('a')).toBeNull();
    expect(host.textContent).toBe('Merge the login fix and Flat price');
  });
  it('stay plain text with no provider around the chat', () => {
    render(<Markdown text="[Merge the login fix](coa:item/ACME-A2)" itemCodes />);
    expect(buttons()).toHaveLength(0);
    expect(host.querySelector('a')).toBeNull();
    expect(host.textContent).toBe('Merge the login fix');
  });
  it('stay plain text when the org has no code prefix', () => {
    chat('[Merge the login fix](coa:item/ACME-A2)', true, '');
    expect(buttons()).toHaveLength(0);
  });
});

const item = (patch: Partial<WaitingItem> = {}): WaitingItem => ({ code: 'ACME-A2', kind: 'A', urgency: 'normal', text: 'Merge PR 4 on the app repo', since: null, escalate: false, action: 'ok', ...patch });

describe('pending cards show the title', () => {
  const card = (i: WaitingItem, onOpen?: (c: string) => void) =>
    render(<WaitingItemCard item={i} orgId="o1" cosName="Ada" leaving={false} onAnswer={() => undefined} onOpen={onOpen} />);

  it('with a title: the title is the card heading, the text below, no item code', () => {
    card(item({ title: 'Merge the login fix' }), () => undefined);
    expect(host.querySelector('.ds-waiting-card__title')?.textContent).toBe('Merge the login fix');
    expect(host.querySelector('.ds-waiting-card__body')?.textContent).toContain('Merge PR 4');
    expect(host.textContent).not.toContain('ACME-A2');
  });
  it('a title with no text left shows no empty text block', () => {
    card(item({ title: 'Call the bank', text: '' }));
    expect(host.querySelector('.ds-waiting-card__title')?.textContent).toBe('Call the bank');
    expect(host.querySelector('.ds-waiting-card__body')).toBeNull();
  });
  it('a title is plain text, never Markdown or HTML', () => {
    card(item({ title: '<b>x</b> `y`' }));
    expect(host.querySelector('.ds-waiting-card__title')?.textContent).toBe('<b>x</b> y');
    expect(host.querySelector('.ds-waiting-card__title b')).toBeNull();
  });
  it('inside an item-code context, item and decision links in the text are reference buttons', () => {
    render(
      <ItemCodeContext.Provider value={{ prefix: 'ACME', onOpen, onOpenDecision }}>
        <WaitingItemCard item={item({ text: 'Settle [the store copy](coa:item/ACME-A5) and [the beta price](coa:decision/12).' })} orgId="o1" cosName="Ada" leaving={false} onAnswer={() => undefined} />
      </ItemCodeContext.Provider>,
    );
    const labels = buttons().map((b) => b.textContent);
    expect(labels).toContain('the store copy');
    expect(labels).toContain('the beta price');
    click(buttons().find((b) => b.textContent === 'the store copy')!);
    expect(onOpen).toHaveBeenCalledWith('ACME-A5', 'the store copy');
    click(buttons().find((b) => b.textContent === 'the beta price')!);
    expect(onOpenDecision).toHaveBeenCalledWith('12', 'the beta price');
  });
  it('without a title: the text is the heading', () => {
    card(item());
    expect(host.querySelector('.ds-waiting-card__title')?.textContent).toContain('Merge PR 4');
    expect(host.querySelector('.ds-waiting-card__body')).toBeNull();
  });
});

describe('the decision dialog', () => {
  const record = { number: '0002', title: 'Flat price for the beta', summary: 'One flat price.', body: '## Context\n\nBecause [x](https://example.com) <b>raw</b>.' };
  it('shows the title, the Summary, the body as safe Markdown, and never the number', () => {
    render(<DecisionView record={record} open onClose={() => undefined} />);
    const dialog = document.querySelector('[role="dialog"]')!;
    const nameId = dialog.getAttribute('aria-labelledby');
    expect(nameId && document.getElementById(nameId)?.textContent).toBe('Flat price for the beta');
    expect(dialog.querySelector('h2')?.textContent).toBe('Flat price for the beta');
    expect(dialog.textContent).toContain('One flat price.');
    expect(Array.from(dialog.querySelectorAll('h3, h2')).map((h) => h.textContent)).toContain('Context');
    expect(dialog.querySelector('b')).toBeNull();
    expect(dialog.textContent).not.toContain('0002');
  });
  it('shows no Summary line for an old record without one', () => {
    render(<DecisionView record={{ ...record, summary: null }} open onClose={() => undefined} />);
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain('One flat price.');
  });
});
