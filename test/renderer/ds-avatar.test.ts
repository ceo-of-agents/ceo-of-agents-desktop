import { describe, expect, it } from 'vitest';
import { isValidElement } from 'react';
import { dsAvatarOf } from '../../src/renderer/ds-avatar';
import { itemOwnerView } from '../../src/renderer/item-owner';
import type { ResolvedLook } from '../../src/shared/looks';
import type { OrgChart, WaitingItem } from '../../src/shared/types';

const look = (over: Partial<ResolvedLook>): ResolvedLook => ({ kind: 'initials', fill: '#2563EB', glyphColour: '#F8FAFC', contrast: 5, icon: null, initials: 'MX', problems: [], ...over }) as ResolvedLook;
const dept = { kind: 'department' as const, id: 'engineering' };

describe('dsAvatarOf resolves the full look: picture, else icon on its colour, else initials', () => {
  it('picture: the picture wins and no icon is drawn', () => {
    const a = dsAvatarOf(look({ kind: 'picture', icon: 'code', pictureStamp: 's' }), dept, 'blob:x', 'Max');
    expect(a.src).toBe('blob:x');
    expect(a.icon).toBeUndefined();
    expect(a.iconNode).toBeUndefined();
  });
  it('a package icon on a named colour', () => {
    const a = dsAvatarOf(look({ kind: 'icon', icon: 'check', fill: '#2563EB' }), dept, undefined, 'Max');
    expect(a.icon).toBe('check');
    expect(a.iconNode).toBeUndefined();
  });
  it('a look named like a kind of work keeps the app drawing, not the package icon of that kind', () => {
    for (const icon of ['pencil', 'glasses', 'hat-glasses', 'briefcase']) {
      const a = dsAvatarOf(look({ kind: 'icon', icon }), dept, undefined, 'Max');
      expect(a.icon).toBeUndefined();
      expect(isValidElement(a.iconNode)).toBe(true);
    }
  });
  it('an icon only the app has is drawn by the app, on a custom hex', () => {
    const a = dsAvatarOf(look({ kind: 'icon', icon: 'piggy-bank', fill: '#123456' }), dept, undefined, 'Max');
    expect(a.color).toBe('#123456');
    expect(a.icon).toBeUndefined();
    expect(isValidElement(a.iconNode)).toBe(true);
  });
  it('a placeholder "?" in the look is replaced by the initials of the name (a department with no icon never shows "?")', () => {
    expect(dsAvatarOf(look({ kind: 'initials', icon: null, initials: '?' }), dept, undefined, 'Max Power').initials).toBe('MP');
    expect(dsAvatarOf(look({ kind: 'initials', icon: null, initials: '' }), dept, undefined, 'Nora').initials).toBe('NO');
    expect(dsAvatarOf(look({ kind: 'initials', icon: null, initials: '?' }), { kind: 'cos' }, undefined, 'Ada').initials).toBe('A');
    expect(dsAvatarOf(look({ kind: 'initials', icon: null, initials: '?' }), dept, undefined, '').initials).toBe('?');
  });
  it('initials when there is no icon or picture', () => {
    const a = dsAvatarOf(look({ kind: 'initials', icon: null, initials: 'MX' }), dept, undefined, 'Max');
    expect(a.initials).toBe('MX');
    expect(a.icon).toBeUndefined();
    expect(a.iconNode).toBeUndefined();
  });
});

describe('the CEO and the chief of staff draw their chosen icon and colour', () => {
  const cos = { kind: 'cos' as const };
  it('a package icon on a named colour', () => {
    const a = dsAvatarOf(look({ kind: 'icon', icon: 'check', fill: '#2563EB' }), cos, undefined, 'Sam');
    expect(a.icon).toBe('check');
    expect(a.look ?? a.color).toBeDefined();
  });
  it('a custom hex is passed as the colour', () => {
    expect(dsAvatarOf(look({ fill: '#123456' }), { kind: 'ceo' }, undefined, 'Ada').color).toBe('#123456');
  });
  it('the reserved violet and teal stay the package defaults', () => {
    for (const [target, fill] of [[{ kind: 'ceo' as const }, '#A78BFA'], [cos, '#2DD4BF']] as const) {
      const a = dsAvatarOf(look({ fill }), target, undefined, 'Ada');
      expect(a.look).toBeUndefined();
      expect(a.color).toBeUndefined();
    }
  });
});

describe('a look with problems carries the warning words', () => {
  it('sets problem on any kind, and none without problems', () => {
    expect(dsAvatarOf(look({ problems: [{ code: 'invalidColour', value: 'x' }] }), dept, undefined, 'Max').problem).toBeTruthy();
    expect(dsAvatarOf(look({}), dept, undefined, 'Max').problem).toBeUndefined();
  });
});

describe('an item with no owner marker is drawn with the chief of staff look', () => {
  it('gives the chief of staff view with its look', () => {
    const cosLook = look({ kind: 'picture', pictureStamp: 'p' });
    const chart = { departments: [], looks: { cos: { resolved: cosLook } } } as unknown as OrgChart;
    const item = { code: 'A-D1', kind: 'D', urgency: 'normal', text: 't', since: null, escalate: false, action: 'decide' } as WaitingItem;
    expect(itemOwnerView(item, chart, 'Ada')).toMatchObject({ name: 'Ada', look: cosLook, target: { kind: 'cos' } });
  });
});
