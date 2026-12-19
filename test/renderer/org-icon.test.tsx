import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { orgIconKey } from '../../src/renderer/org-icon-cache';
import { orgIconNotice } from '../../src/renderer/settings-logic';
import { OrgAvatar, orgAvatarOf } from '../../src/renderer/OrgIcon';

describe('org icon helpers', () => {
  it('the cache key changes with the stamp and is null without one', () => {
    expect(orgIconKey('o1', '1-2')).toBe('o1|1-2');
    expect(orgIconKey('o1', '3-2')).not.toBe(orgIconKey('o1', '1-2'));
    expect(orgIconKey('o1', null)).toBeNull();
    expect(orgIconKey('o1', undefined)).toBeNull();
  });
  it('the notice after a pick', () => {
    expect(orgIconNotice(null)).toBeNull();
    expect(orgIconNotice({ ok: true })).toEqual({ kind: 'saved' });
    expect(orgIconNotice({ ok: false, error: 'tooLarge' })).toEqual({ kind: 'error', key: 'orgIcon.error.tooLarge' });
    expect(orgIconNotice({ ok: false, error: 'unsupported' })).toEqual({ kind: 'error', key: 'orgIcon.error.unsupported' });
  });
  it('draws the org avatar with initials until the image has loaded', () => {
    const html = renderToStaticMarkup(<OrgAvatar orgId="o1" iconStamp="1-2" name="ACME Corp" />);
    expect(html).toContain('ds-avatar--org');
    expect(html).toContain('>AC<');
  });
  it('one helper feeds every org avatar: two letters at 40 px, one at 20 px, the picture as src', () => {
    expect(orgAvatarOf('ACME Corp', 'data:x', 40)).toEqual({ kind: 'org', name: 'ACME Corp', src: 'data:x', initials: 'AC' });
    expect(orgAvatarOf('ACME Corp', null, 20).initials).toBe('A');
  });
});
