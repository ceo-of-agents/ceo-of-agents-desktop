// @vitest-environment jsdom
// The picker of a new scheduled task's connectors. All data is invented.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScheduledConnectorPicker } from '../../src/renderer/ScheduledConnectorPicker';
import type { ScheduledConnectorChoice } from '../../src/shared/scheduled-plan';
import { t } from '../../src/shared/strings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const choice = (name: string, state: ScheduledConnectorChoice['state']): ScheduledConnectorChoice => ({ id: name.toLowerCase(), name, state });
const CHOICES = [choice('Drive', 'ready'), choice('Mail', 'unknown'), choice('Notes', 'notGiven'), choice('Sheets', 'missing')];

let host: HTMLDivElement;
let root: Root;
const changed = vi.fn();
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  changed.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function Form({ choices, complete, start }: { choices: ScheduledConnectorChoice[]; complete: boolean; start: string[] }) {
  const [value, setValue] = useState(start);
  return <ScheduledConnectorPicker choices={choices} complete={complete} ownerName="Mia" value={value} onChange={(ids) => (changed(ids), setValue(ids))} />;
}
const show = (choices = CHOICES, start: string[] = [], complete = true) => act(() => root.render(<Form choices={choices} complete={complete} start={start} />));
const boxes = () => [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
const look = () => boxes().map((b) => [b.checked, b.disabled]);
const press = (i: number) => act(() => boxes()[i].click());

describe('the connectors of a new task', () => {
  it('ticks none by itself, and says the state of each', () => {
    show();
    expect(look()).toEqual([[false, false], [false, false], [false, true], [false, true]]);
    for (const text of ['Can use', 'None is included until you choose it.', 'Ready', 'Not known', 'Mia does not have it', 'Not connected on this account']) expect(host.textContent).toContain(text);
    expect(host.textContent).not.toContain('We could not');
  });

  it('gives the ticked ids in the order shown, and warns once for those not checked', () => {
    show([choice('Drive', 'unknown'), choice('Mail', 'unknown')]);
    expect(host.textContent).not.toContain('could not check');
    press(1);
    press(0);
    expect(changed).toHaveBeenLastCalledWith(['drive', 'mail']);
    expect(host.textContent!.split('We could not check the connectors.')).toHaveLength(2);
  });

  it('lets one that can no longer be picked be unticked, then not ticked again', () => {
    show(CHOICES, ['notes']);
    expect(look()[2]).toEqual([true, false]);
    press(2);
    expect(changed).toHaveBeenLastCalledWith([]);
    expect(look()[2]).toEqual([false, true]);
  });

  it('says when the owner has none', () => {
    show([]);
    expect(host.textContent).toContain('Mia has no connector yet');
  });

  it('says when the list was not read whole, and ticks nothing more', () => {
    show(CHOICES, ['drive'], false);
    expect(host.textContent).toContain(t('scheduled.connector.listUnread'));
    expect(look().map((b) => b[1])).toEqual([false, true, true, true]);
    show([], [], false);
    expect(host.textContent).not.toContain('has no connector');
  });
});
