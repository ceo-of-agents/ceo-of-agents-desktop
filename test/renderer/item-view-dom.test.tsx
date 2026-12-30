// @vitest-environment jsdom
// Opening a pending item from a code in chat or a card of the panel: both land in the focus view, which always closes.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ItemCodeContext, Markdown } from '../../src/renderer/Markdown';
import { WaitingItemCard } from '../../src/renderer/WaitingCard';
import { WaitingFocus } from '../../src/renderer/WaitingFocus';
import { useFocusView } from '../../src/renderer/useFocusOrg';
import { useOpenItem } from '../../src/renderer/useOpenItem';
import { GroupDetail } from '../../src/renderer/GroupDetail';
import { pendingStore } from '../../src/renderer/pending-send';
import type { CoaApi, WaitingItem } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (code: string, patch: Partial<WaitingItem> = {}): WaitingItem => ({ code, kind: 'A', urgency: 'normal', text: `Text of ${code}`, since: null, escalate: false, action: 'ok', ...patch });
const OPTIONS = [{ key: 'a', label: 'Free tier' }, { key: 'b', label: 'Paid tier' }];
const D3 = item('ACME-D3', {
  kind: 'D', action: 'decide', text: 'Which plan?', options: OPTIONS,
  card: { context: 'Long context here', recommendation: 'Pick b', options: OPTIONS, proposedBy: null, escalate: false },
});
const HEAD = item('ACME-A20', { action: 'wait' as WaitingItem['action'] });
const KID = item('ACME-A21', { parent: 'ACME-A20' });
const ITEMS = [item('ACME-A12'), D3, HEAD, KID];

// The title each code shows in chat (App builds it from the pending list; A99 stands for a line that left the list a moment ago).
const TITLES = new Map([...ITEMS.map((i) => [i.code, i.text] as const), ['ACME-A99', 'Old item']]);

// The wiring of App: one `useFocusView` behind `useOpenItem`, handed to the chat codes and the panel cards, and to the header button and
// the menu.
let menu: () => void = () => undefined;
let notices: string[] = [];
function Wiring({ items = ITEMS }: { items?: WaitingItem[] }) {
  const { focusOrg, focusStart, openFocus, closeFocus } = useFocusView('org1', items, (code, title) => notices.push(title ? `${code}|${title}` : code));
  const { openItem, groupCode, openChild, closeGroup } = useOpenItem({ orgId: 'org1', items, openFocus });
  menu = () => openFocus();
  return (
    <ItemCodeContext.Provider value={{ prefix: 'ACME', onOpen: openItem, titles: TITLES }}>
      <div id="chat">
        <Markdown text="Please look at ACME-D3, ACME-A12, ACME-A99 and ACME-A20. [Pick the plan](coa:item/ACME-D3) [Gone item](coa:item/ACME-A98)" itemCodes />
      </div>
      <div id="panel">
        <button id="header" onClick={() => openFocus()}>Focus</button>
        <WaitingItemCard item={D3} orgId="org1" cosName="Ada" leaving={false} onAnswer={() => undefined} onOpen={openItem} />
      </div>
      <WaitingFocus open={focusOrg === 'org1'} orgId="org1" items={items} startAt={focusStart} onClose={closeFocus} onReply={() => undefined} />
      <GroupDetail orgId="org1" group={items.find((i) => i.code === groupCode) ?? null} items={items} onOpenChild={openChild} onClose={closeGroup} />
    </ItemCodeContext.Provider>
  );
}

let host: HTMLDivElement;
let root: Root;
const render = (el: React.ReactElement) => act(() => root.render(el));
const click = (el: Element) => act(() => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
const codeBtn = (code: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('#chat button.item-code')).find((b) => b.textContent === TITLES.get(code))!;
const cardOf = () => host.querySelector<HTMLElement>('#panel .ds-waiting-card__title-button')!;
const dialogs = () => document.querySelectorAll('[role="dialog"]');
const slideLabel = () => document.querySelector('[aria-roledescription="slide"]')?.getAttribute('aria-label');
const buttonTexts = () => Array.from(document.querySelectorAll('.ds-focus-view__actions button, .ds-focus-view__options button')).map((b) => b.textContent?.trim());
const esc = () => act(() => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
const settle = () => act(() => vi.advanceTimersByTime(300));
const closeX = () => click(Array.from(document.querySelectorAll<HTMLButtonElement>('.ds-focus-view__head button')).find((b) => b.textContent?.trim() === 'Back to app')!);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  (window as unknown as { coa: Partial<CoaApi> }).coa = { openExternal: vi.fn(), send: vi.fn().mockResolvedValue(undefined) } as unknown as Partial<CoaApi>;
  notices = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  render(<Wiring />);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  pendingStore.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('one view for every way in', () => {
  it('a code in chat opens the focus view on that item, with the same actions as a card click', () => {
    click(codeBtn('ACME-D3'));
    expect(dialogs().length).toBe(1);
    expect(dialogs()[0].getAttribute('aria-label')).toBe('Waiting on you, focus view');
    expect(slideLabel()).toContain('Which plan?');
    expect(document.querySelector('.ds-focus-view')?.textContent).toContain('Long context here');
    const fromCode = { actions: buttonTexts() };
    expect(fromCode.actions).toEqual(expect.arrayContaining(['a Free tier', 'b Paid tier', 'Reply']));
    closeX();
    settle();
    expect(dialogs().length).toBe(0);

    click(cardOf());
    expect(slideLabel()).toContain('Which plan?');
    expect(buttonTexts()).toEqual(fromCode.actions);
  });

  it('the actions work from a code click (Approve starts the pending action)', () => {
    click(codeBtn('ACME-A12'));
    click(Array.from(document.querySelectorAll('.ds-focus-view__actions button')).find((b) => b.textContent === 'Approve')!);
    expect(pendingStore.list('org1').map((x) => x.code)).toEqual(['ACME-A12']);
  });

  it('a title link opens exactly that item, like its code; a gone one shows the notice with its title', () => {
    const link = (title: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('#chat button.item-code')).find((b) => b.textContent === title)!;
    click(link('Pick the plan'));
    expect(slideLabel()).toContain('Which plan?');
    expect(document.querySelector('.ds-focus-view')?.textContent).toContain('Long context here');
    closeX();
    settle();
    click(link('Gone item'));
    expect(notices).toEqual(['ACME-A98|Gone item']);
    expect(dialogs().length).toBe(0);
  });

  it('a {wait} heading opens its own detail, not a child', () => {
    click(codeBtn('ACME-A20'));
    expect(document.querySelector('.ds-focus-view')).toBeNull();
    expect(document.querySelector('.ds-dialog__title')?.textContent).toBe('Text of ACME-A20');
    expect(document.querySelector('[data-group-item="ACME-A21"]')).not.toBeNull();
    expect(notices).toEqual([]);
  });

  it('a code that is no longer pending shows a notice and opens nothing', () => {
    click(codeBtn('ACME-A99'));
    expect(notices).toEqual(['ACME-A99|Old item']);
    expect(dialogs().length).toBe(0);
    // acted on and in the undo window: also gone from the deck
    click(codeBtn('ACME-A12'));
    click(Array.from(document.querySelectorAll('.ds-focus-view__actions button')).find((b) => b.textContent === 'Approve')!);
    closeX();
    settle();
    click(codeBtn('ACME-A12'));
    expect(notices).toEqual(['ACME-A99|Old item', 'ACME-A12|Text of ACME-A12']);
    expect(dialogs().length).toBe(0);
  });
});

describe('Esc and the Back button always close it', () => {
  const entries: Array<[string, () => void, () => HTMLElement]> = [
    ['a code in chat', () => click(codeBtn('ACME-D3')), () => codeBtn('ACME-D3')],
    ['a card click (mouse, focus stays on the page)', () => click(cardOf()), () => document.body],
    ['the header button', () => click(host.querySelector('#header')!), () => host.querySelector<HTMLElement>('#header')!],
    ['the menu', () => act(() => menu()), () => document.body],
  ];
  for (const [name, open, opener] of entries) {
    for (const how of ['Esc', 'X'] as const) {
      it(`${how} closes the view opened from ${name}, leaves nothing open and returns focus`, () => {
        const el = opener();
        if (el !== document.body) el.focus();
        open();
        expect(dialogs().length).toBe(1);
        if (how === 'Esc') esc();
        else closeX();
        settle();
        expect(dialogs().length).toBe(0);
        expect(document.querySelector('.ds-focus-view-layer')).toBeNull();
        if (el !== document.body) expect(document.activeElement).toBe(el);
      });
    }
  }

  it('opening another item while the view is leaving or on screen moves it there, and one Esc still closes it', () => {
    click(codeBtn('ACME-D3'));
    esc();
    act(() => vi.advanceTimersByTime(50));
    click(codeBtn('ACME-A12'));
    settle();
    expect(dialogs().length).toBe(1);
    expect(slideLabel()).toContain('Text of ACME-A12');
    act(() => menu());
    esc();
    settle();
    expect(dialogs().length).toBe(0);
  });

  it('opening from the menu while it is open does not stack a second overlay', () => {
    click(cardOf());
    act(() => menu());
    expect(dialogs().length).toBe(1);
    closeX();
    settle();
    expect(dialogs().length).toBe(0);
  });
});
