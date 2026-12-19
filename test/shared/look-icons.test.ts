import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GENERATED_FILE, computeIconList, renderGenerated } from '../../scripts/lucide-icons.mjs';
import {
  ALLOWED_ICON_NAMES, DENIED_ICON_PARTS, ICON_SYNONYMS, SUGGESTED_ICONS, PICKER_ICON_NAMES, canonicalIconName, iconRefusal, isFormattingIcon, isIconAllowed, searchIcons, suggestedIcons,
} from '../../src/shared/look-icons';
import { LUCIDE_DEPRECATED_ICONS, LUCIDE_ICON_ALIASES, LUCIDE_ICON_NAMES, LUCIDE_VERSION } from '../../src/shared/lucide-icons.generated';
import { ROLE_DEFAULTS } from '../../src/shared/looks';

describe('the generated icon list', () => {
  it('is up to date with the installed lucide-react (run `node scripts/lucide-icons.mjs` after an update)', () => {
    expect(fs.readFileSync(GENERATED_FILE, 'utf8')).toBe(renderGenerated(computeIconList()));
    const pkg = JSON.parse(fs.readFileSync('node_modules/lucide-react/package.json', 'utf8')) as { version: string };
    expect(LUCIDE_VERSION).toBe(pkg.version);
  });
  it('lists canonical names sorted, with the deprecated icons apart and aliases pointing at listed icons', () => {
    expect(LUCIDE_ICON_NAMES.length).toBeGreaterThan(1500);
    expect([...LUCIDE_ICON_NAMES]).toEqual([...LUCIDE_ICON_NAMES].sort());
    expect(LUCIDE_DEPRECATED_ICONS.length).toBeGreaterThan(0);
    for (const d of LUCIDE_DEPRECATED_ICONS) expect(LUCIDE_ICON_NAMES).not.toContain(d);
    for (const [alias, target] of Object.entries(LUCIDE_ICON_ALIASES)) {
      expect(LUCIDE_ICON_NAMES, alias).toContain(target);
      expect(LUCIDE_ICON_NAMES).not.toContain(alias);
    }
  });
});

describe('allow test', () => {
  it('allows icons of the bundled set and their aliases', () => {
    for (const n of ['code', 'scale', 'pen-tool', 'heart-pulse', 'piggy-bank', 'workflow', 'folder-open', 'scale-3-d']) expect(isIconAllowed(n), n).toBe(true);
    expect(canonicalIconName('scale-3-d')).toBe('scale-3d');
    expect(canonicalIconName('scale')).toBe('scale');
    expect(canonicalIconName('nope')).toBeNull();
  });
  it('refuses unknown names and anything that is not exactly a name', () => {
    for (const n of ['cod', 'Code', 'CODE', ' code', 'code ', '', 'constructor', 'toString', '__proto__', '../code', 'code.svg']) expect(isIconAllowed(n), n).toBe(false);
    for (const n of [null, undefined, 1, {}, ['code']]) expect(isIconAllowed(n)).toBe(false);
  });
  it('refuses deprecated icons', () => {
    for (const d of LUCIDE_DEPRECATED_ICONS) {
      expect(isIconAllowed(d), d).toBe(false);
      expect(iconRefusal(d)).toBe('denied');
    }
    expect(isIconAllowed('badge-euro')).toBe(false);
  });
  it('refuses every icon with a star, stars, sparkle, sparkles or asterisk part, and no listed icon has one', () => {
    expect(DENIED_ICON_PARTS).toEqual(['star', 'stars', 'sparkle', 'sparkles', 'asterisk']);
    const all = [...LUCIDE_ICON_NAMES, ...Object.keys(LUCIDE_ICON_ALIASES)];
    const spark = all.filter((n) => n.split('-').some((p) => DENIED_ICON_PARTS.includes(p)));
    expect(spark.length).toBeGreaterThan(5);
    for (const n of spark) {
      expect(isIconAllowed(n), n).toBe(false);
      expect(ALLOWED_ICON_NAMES).not.toContain(n);
    }
    for (const n of ['star', 'sparkles', 'sparkle', 'asterisk', 'star-half', 'map-pin-star']) if (all.includes(n)) expect(isIconAllowed(n)).toBe(false);
    // a part, not a substring: "starburst-like" names that merely contain the letters stay allowed
    expect(isIconAllowed('chart-line')).toBe(true);
    expect(ALLOWED_ICON_NAMES.every((n) => LUCIDE_ICON_NAMES.includes(n))).toBe(true);
  });
  it('tells unknown from denied', () => {
    expect(iconRefusal('code')).toBeNull();
    expect(iconRefusal('cod')).toBe('unknown');
    expect(iconRefusal('sparkles')).toBe('denied');
    expect(iconRefusal('badge-euro')).toBe('denied');
    expect(iconRefusal('made-up-star')).toBe('unknown');
  });
});

describe('suggested and role icons', () => {
  it('the 16 icons of the old list are allowed', () => {
    expect(SUGGESTED_ICONS).toHaveLength(16);
    for (const n of SUGGESTED_ICONS) expect(isIconAllowed(n), n).toBe(true);
  });
  it('the role icon comes first, then the 16, no icon twice', () => {
    expect(suggestedIcons('workflow')).toEqual(['workflow', ...SUGGESTED_ICONS]);
    expect(suggestedIcons('scale')).toEqual(['scale', ...SUGGESTED_ICONS.filter((n) => n !== 'scale')]);
    expect(suggestedIcons(null)).toEqual([...SUGGESTED_ICONS]);
    expect(suggestedIcons('sparkles')).toEqual([...SUGGESTED_ICONS]);
  });
  it('every role default icon is allowed', () => {
    for (const v of Object.values(ROLE_DEFAULTS)) expect(isIconAllowed(v.icon)).toBe(true);
  });
});

describe('search', () => {
  it('finds scale from law and wallet from money, synonyms first', () => {
    expect(searchIcons('law').slice(0, 3)).toEqual(['scale', 'gavel', 'landmark']);
    expect(searchIcons('money').slice(0, 4)).toEqual(['wallet', 'banknote', 'coins', 'piggy-bank']);
    expect(searchIcons('legal')).toContain('scale');
  });
  it('has every synonym of the spec and each target is an allowed icon', () => {
    const spec: Record<string, string[]> = {
      law: ['scale', 'gavel', 'landmark'], legal: ['scale', 'gavel', 'landmark'],
      money: ['wallet', 'banknote', 'coins', 'piggy-bank'], finance: ['wallet', 'banknote', 'coins', 'piggy-bank'],
      marketing: ['megaphone', 'share-2', 'at-sign'], social: ['megaphone', 'share-2', 'at-sign'],
      design: ['palette', 'pen-tool', 'brush'], code: ['code', 'terminal', 'git-branch'], dev: ['code', 'terminal', 'git-branch'],
      tax: ['calculator', 'receipt'], ops: ['workflow', 'settings-2'], health: ['heart-pulse', 'stethoscope'],
      docs: ['folder-open', 'file-text'], paperwork: ['folder-open', 'file-text'], people: ['users'], hr: ['users'],
      sales: ['handshake', 'briefcase'], data: ['chart-line', 'database'], support: ['headphones'], research: ['flask-conical', 'search'],
    };
    expect(ICON_SYNONYMS).toEqual(spec);
    for (const [word, targets] of Object.entries(spec)) for (const n of targets) expect(isIconAllowed(n), `${word} -> ${n}`).toBe(true);
    for (const word of Object.keys(spec)) expect(searchIcons(word).slice(0, spec[word].length), word).toEqual(spec[word]);
  });
  it('matches the name split on dashes: whole parts before prefixes, every word must match', () => {
    const r = searchIcons('pen');
    expect(r).toContain('pen-tool');
    expect(r.indexOf('pen')).toBeLessThan(r.indexOf('pencil'));
    expect(searchIcons('git branch')).toContain('git-branch');
    expect(searchIcons('git-branch')).toContain('git-branch');
    expect(searchIcons('GIT')).toContain('git-branch');
    expect(searchIcons('heart pulse')[0]).toBe('heart-pulse');
    expect(searchIcons('zzzzqq')).toEqual([]);
  });
  it('never returns a denied icon, an alias or a duplicate, and an empty query returns nothing', () => {
    for (const q of ['star', 'sparkle', 'asterisk', 'euro', 'badge', 'scale']) {
      const r = searchIcons(q);
      expect(new Set(r).size).toBe(r.length);
      for (const n of r) {
        expect(isIconAllowed(n), n).toBe(true);
        expect(n in LUCIDE_ICON_ALIASES).toBe(false);
      }
    }
    expect(searchIcons('star')).not.toContain('star');
    expect(searchIcons('')).toEqual([]);
    expect(searchIcons('   ')).toEqual([]);
    expect(searchIcons('badge', 5)).toHaveLength(5);
    expect(searchIcons(undefined as unknown as string)).toEqual([]);
  });
});

describe('the avatar picker list', () => {
  it('leaves out text-formatting and alignment glyphs but keeps useful ones', () => {
    for (const n of ['arrow-down-a-z', 'align-center-horizontal', 'align-horizontal-distribute-center', 'text-align-start', 'heading-1', 'italic', 'a-large-small']) {
      expect(isFormattingIcon(n), n).toBe(true);
      expect(PICKER_ICON_NAMES, n).not.toContain(n);
      expect(isIconAllowed(n), n).toBe(true);
    }
    for (const n of ['file-text', 'book-open-text', 'scale', 'briefcase', 'pc-case']) expect(PICKER_ICON_NAMES, n).toContain(n);
  });
  it('opens with the role-related icons', () => {
    expect(PICKER_ICON_NAMES.slice(0, 3)).toEqual(['scale', 'gavel', 'landmark']);
  });
});
