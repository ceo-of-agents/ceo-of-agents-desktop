import { describe, expect, it } from 'vitest';
import { pickCeoPicture } from '../../src/renderer/ceo-look';
import type { LooksState, ResolvedLook } from '../../src/shared/looks';

const look = (kind: ResolvedLook['kind'], pictureStamp: string | null): ResolvedLook => ({ kind, fill: '#a78bfa', glyphColour: '#fff', contrast: 5, icon: null, initials: 'C', pictureStamp, problems: [] });
const looks = (l: ResolvedLook): LooksState => ({ ceo: { resolved: l } } as unknown as LooksState);

describe('pickCeoPicture', () => {
  it('takes the first org whose CEO look is a picture', () => {
    const got = pickCeoPicture([
      { orgId: 'a', looks: looks(look('initials', null)) },
      { orgId: 'b', looks: null },
      { orgId: 'c', looks: looks(look('picture', '1-2')) },
      { orgId: 'd', looks: looks(look('picture', '3-4')) },
    ]);
    expect(got?.orgId).toBe('c');
  });
  it('null when no org has one (initials stay the fallback)', () => {
    expect(pickCeoPicture([{ orgId: 'a', looks: looks(look('initials', null)) }])).toBeNull();
    expect(pickCeoPicture([])).toBeNull();
  });
});
