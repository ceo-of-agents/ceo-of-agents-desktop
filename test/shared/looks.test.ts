import { describe, expect, it } from 'vitest';
import {
  CEO_DEFAULT, COS_DEFAULT, CUSTOM_DEFAULT, INK, PAPER, RESERVED_COLOURS, ROLE_DEFAULTS, SWATCHES,
  colourNameToHex, colourToStore, contrastRatio, departmentDefaults, firstLetter, formatContrast, glyphOn, hexToColourName, hueHint, hueSaturation, initialsOf, luminance, normaliseHex, parseColour, resolveLook, roleDefault, sameEntry,
  type PictureInfo, type ResolveInput,
} from '../../src/shared/looks';
import { contrastText, hueHintText, lookFileProblemText, lookProblemText } from '../../src/shared/look-texts';
import { isIconAllowed } from '../../src/shared/look-icons';

describe('palette', () => {
  it('has the ten swatches in picker order, then the two reserved colours', () => {
    expect(SWATCHES.map((s) => `${s.name} ${s.hex}`)).toEqual([
      'neutral #1E293B', 'steel #475569', 'silver #CBD5E1', 'blue #60A5FA', 'navy #1E40AF', 'pink #F472B6', 'fuchsia #E879F9', 'plum #9D174D', 'lime #A3E635', 'moss #365314',
    ]);
    expect(RESERVED_COLOURS).toEqual([{ name: 'violet-ceo', hex: '#A78BFA' }, { name: 'teal-cos', hex: '#2DD4BF' }]);
  });
});

describe('colour parsing', () => {
  it('accepts swatch and reserved names in any case', () => {
    expect(parseColour('blue')).toBe('#60A5FA');
    expect(parseColour(' Fuchsia ')).toBe('#E879F9');
    expect(parseColour('violet-ceo')).toBe('#A78BFA');
    expect(parseColour('TEAL-COS')).toBe('#2DD4BF');
    expect(colourNameToHex('nope')).toBeNull();
  });
  it('accepts #RGB and #RRGGBB, with or without #, any case, and normalises to uppercase #RRGGBB', () => {
    for (const v of ['#60a5fa', '60A5FA', '#60A5FA', ' 60a5FA ']) expect(parseColour(v)).toBe('#60A5FA');
    expect(parseColour('#6af')).toBe('#66AAFF');
    expect(parseColour('6AF')).toBe('#66AAFF');
    expect(normaliseHex('#abc')).toBe('#AABBCC');
  });
  it('refuses everything else', () => {
    for (const v of ['', '#', '#12', '#1234', '#12345', '#1234567', '#GGGGGG', 'teal', 'rgb(1,2,3)', '##123456', '12 34 56']) expect(parseColour(v)).toBeNull();
    expect(parseColour(123456 as unknown as string)).toBeNull();
    expect(normaliseHex('blue')).toBeNull();
  });
  it('colourToStore keeps swatch names and writes custom colours as #RRGGBB', () => {
    expect(colourToStore('Blue')).toBe('blue');
    expect(colourToStore('violet-ceo')).toBe('violet-ceo');
    expect(colourToStore('#60a5fa')).toBe('#60A5FA'); // a custom colour that equals a swatch stays a hex when typed as one
    expect(colourToStore('6af')).toBe('#66AAFF');
    expect(colourToStore('nope')).toBeNull();
  });
  it('hexToColourName finds the swatch of a hex', () => {
    expect(hexToColourName('#60a5fa')).toBe('blue');
    expect(hexToColourName('#2dd4bf')).toBe('teal-cos');
    expect(hexToColourName('#123456')).toBeNull();
  });
});

describe('contrast and glyph colour', () => {
  // Spec section 4 table: swatch, glyph, contrast (2 decimals).
  const TABLE: Array<[string, string, string]> = [
    ['neutral', PAPER, '13.98'], ['steel', PAPER, '7.24'], ['silver', INK, '12.02'], ['blue', INK, '7.02'], ['navy', PAPER, '8.34'],
    ['pink', INK, '6.74'], ['fuchsia', INK, '7.25'], ['plum', PAPER, '7.54'], ['lime', INK, '11.84'], ['moss', PAPER, '8.35'],
    ['violet-ceo', INK, '6.56'], ['teal-cos', INK, '9.59'],
  ];
  it.each(TABLE)('%s: glyph %s at %s:1', (name, glyph, ratio) => {
    const g = glyphOn(colourNameToHex(name)!);
    expect(g.colour).toBe(glyph);
    expect(g.contrast.toFixed(2)).toBe(ratio);
  });
  it('black on white is 21:1 and the formatted label has one decimal', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(luminance('#FFFFFF')).toBeCloseTo(1, 5);
    expect(formatContrast(glyphOn('#60A5FA').contrast)).toBe('7.0:1');
    expect(formatContrast(21)).toBe('21.0:1');
    expect(formatContrast(7.2449, 2)).toBe('7.24:1');
  });
  it('picks the higher contrast, ties to ink, and never goes below 4.13:1 on any fill', () => {
    let min = Infinity;
    // Collected and asserted once: an expect call for each of the 140,608 colours takes seconds on a loaded computer.
    const wrong: string[] = [];
    for (let r = 0; r < 256; r += 5) for (let g = 0; g < 256; g += 5) for (let b = 0; b < 256; b += 5) {
      const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
      const got = glyphOn(hex);
      const best = Math.max(contrastRatio(hex, INK), contrastRatio(hex, PAPER));
      // The limit of toBeCloseTo(best, 9); written so that NaN counts as wrong.
      if (!(Math.abs(got.contrast - best) < 5e-10)) wrong.push(hex);
      min = Math.min(min, got.contrast);
    }
    expect(wrong).toEqual([]);
    expect(min).toBeGreaterThanOrEqual(4.13);
    // a mid grey near the switch point
    expect(glyphOn('#777777').contrast).toBeGreaterThanOrEqual(4.13);
  });
});

describe('hue hint', () => {
  it('no swatch carries a hint (they stay away from the hues the app uses)', () => {
    for (const s of SWATCHES) expect(hueHint(s.hex), s.name).toBeNull();
  });
  it('names the chief of staff, you and status near their hues', () => {
    expect(hueHint('#14B8A6')).toBe('cos'); // teal, hue ~173
    expect(hueHint('#2DD4BF')).toBe('cos');
    expect(hueHint('#A78BFA')).toBe('ceo');
    expect(hueHint('#8B5CF6')).toBe('ceo'); // violet, hue 258
    expect(hueHint('#EF4444')).toBe('status'); // red
    expect(hueHint('#FB923C')).toBe('status'); // orange
    expect(hueHint('#FACC15')).toBe('status'); // yellow
    expect(hueHint('#4ADE80')).toBe('status'); // green
  });
  it('is quiet below 35 percent saturation and outside 15 degrees', () => {
    expect(hueHint('#8A7F7F')).toBeNull(); // greyish red
    expect(hueHint('#808080')).toBeNull();
    expect(hueHint('#3B82F6')).toBeNull(); // blue 217
    expect(hueHint('#2DD4F0')).toBeNull(); // hue ~187, 15+ degrees from teal
  });
  it('measures the hue circularly (red wraps at 360)', () => {
    expect(hueSaturation('#FF0010').hue).toBeGreaterThan(350);
    expect(hueHint('#FF0010')).toBe('status');
    expect(hueSaturation('#808080')).toEqual({ hue: 0, saturation: 0 });
  });
  it('texts', () => {
    expect(hueHintText('cos')).toBe('Close to a colour the app uses for the chief of staff. It may be confusing.');
    expect(hueHintText('ceo')).toContain('for you.');
    expect(hueHintText('status')).toContain('for status.');
    expect(contrastText(7.02)).toBe('Icon contrast 7.0:1');
  });
});

describe('defaults', () => {
  it('has the role table of the spec', () => {
    const table = Object.entries(ROLE_DEFAULTS).map(([k, v]) => `${k}:${v.icon}:${v.colour}`);
    expect(table).toEqual([
      'engineering:code:blue', 'design-brand:palette:pink', 'business:briefcase:navy', 'growth-social:megaphone:fuchsia', 'legal:scale:steel', 'finance:wallet:moss',
      'tax:calculator:silver', 'operations:workflow:lime', 'health:heart-pulse:plum', 'money:piggy-bank:moss', 'paperwork:folder-open:steel',
    ]);
    for (const v of Object.values(ROLE_DEFAULTS)) expect(isIconAllowed(v.icon)).toBe(true);
  });
  it('custom and unknown roles show initials on neutral; the CEO is violet and the chief of staff teal', () => {
    for (const r of ['custom', 'own', '', 'constructor', 'toString']) expect(roleDefault(r)).toEqual(CUSTOM_DEFAULT);
    expect(CUSTOM_DEFAULT).toEqual({ icon: null, colour: 'neutral' });
    expect(CEO_DEFAULT).toEqual({ icon: null, colour: 'violet-ceo' });
    expect(COS_DEFAULT).toEqual({ icon: null, colour: 'teal-cos' });
  });
  it('the first department keeps a shared colour, later ones take the next free swatch in palette order (neutral excluded)', () => {
    const d = departmentDefaults([
      { id: 'fin', catalogRole: 'finance' }, // moss
      { id: 'mon', catalogRole: 'money' }, // moss again
      { id: 'leg', catalogRole: 'legal' }, // steel
      { id: 'pap', catalogRole: 'paperwork' }, // steel again
      { id: 'cus', catalogRole: 'custom' },
      { id: 'cus2', catalogRole: 'custom' },
    ]);
    expect(d.get('fin')).toEqual({ icon: 'wallet', colour: 'moss' });
    // used: moss, steel -> free in order: silver, blue, navy, ...
    expect(d.get('mon')).toEqual({ icon: 'piggy-bank', colour: 'silver' });
    expect(d.get('pap')).toEqual({ icon: 'folder-open', colour: 'blue' });
    expect(d.get('leg')).toEqual({ icon: 'scale', colour: 'steel' });
    expect(d.get('cus')).toEqual(CUSTOM_DEFAULT);
    expect(d.get('cus2')).toEqual(CUSTOM_DEFAULT);
  });
  it('a free swatch is one no other department uses, also not one another department keeps later in the list', () => {
    const d = departmentDefaults([
      { id: 'a', catalogRole: 'finance' },
      { id: 'b', catalogRole: 'money' },
      { id: 'c', catalogRole: 'tax' }, // silver
    ]);
    expect(d.get('b')?.colour).toBe('steel'); // moss and silver are used; steel is the first free swatch
  });
  it('colours taken by explicit entries are not handed out; with no swatch free the shared default stays', () => {
    const d = departmentDefaults([{ id: 'a', catalogRole: 'finance' }, { id: 'b', catalogRole: 'money' }], ['steel', 'silver', '#60a5fa']);
    expect(d.get('b')?.colour).toBe('navy');
    const all = SWATCHES.filter((s) => s.name !== 'neutral' && s.name !== 'moss').map((s) => s.name);
    expect(departmentDefaults([{ id: 'a', catalogRole: 'finance' }, { id: 'b', catalogRole: 'money' }], all).get('b')?.colour).toBe('moss');
  });
});

describe('initials', () => {
  it('words and letters', () => {
    expect(initialsOf('Lena Park')).toBe('LP');
    expect(initialsOf('lena')).toBe('LE');
    expect(initialsOf('  ')).toBe('?');
    expect(firstLetter('ada')).toBe('A');
    expect(firstLetter('')).toBe('?');
  });
});

describe('resolveLook', () => {
  const NONE: PictureInfo = { exists: false, valid: false, stamp: null };
  const GOOD: PictureInfo = { exists: true, valid: true, stamp: '10-20' };
  const BAD: PictureInfo = { exists: true, valid: false, stamp: null };
  const input = (over: Partial<ResolveInput> = {}): ResolveInput => ({
    subject: 'department', name: 'Lena Park', entry: null, roleDefault: ROLE_DEFAULTS['design-brand'], picture: NONE, ...over,
  });

  it('no entry: the role default', () => {
    const r = resolveLook(input());
    expect(r).toMatchObject({ kind: 'icon', icon: 'palette', fill: '#F472B6', glyphColour: INK, initials: 'LP', pictureStamp: null, problems: [] });
    expect(r.contrast).toBeGreaterThan(6.7);
  });
  it('no entry and a custom department: initials on neutral', () => {
    expect(resolveLook(input({ roleDefault: CUSTOM_DEFAULT }))).toMatchObject({ kind: 'initials', icon: null, fill: '#1E293B', glyphColour: PAPER, initials: 'LP' });
  });
  it('the CEO and the chief of staff: one letter on violet and teal', () => {
    expect(resolveLook(input({ subject: 'ceo', name: 'sam', roleDefault: CEO_DEFAULT }))).toMatchObject({ kind: 'initials', fill: '#A78BFA', initials: 'S' });
    expect(resolveLook(input({ subject: 'cos', name: 'Ada', roleDefault: COS_DEFAULT }))).toMatchObject({ kind: 'initials', fill: '#2DD4BF', initials: 'A' });
  });
  it('an entry: its icon (canonical name) on its colour, a custom hex normalised', () => {
    expect(resolveLook(input({ entry: { icon: 'scale-3-d', colour: '#6af' } }))).toMatchObject({ kind: 'icon', icon: 'scale-3d', fill: '#66AAFF', glyphColour: INK, problems: [] });
    expect(resolveLook(input({ entry: { colour: 'navy' } }))).toMatchObject({ kind: 'icon', icon: 'palette', fill: '#1E40AF', glyphColour: PAPER }); // icon from the default
  });
  it('a picture: used when asked for and valid, with the stamp, keeping icon and colour for the fallback', () => {
    expect(resolveLook(input({ entry: { picture: true, icon: 'code', colour: 'blue' }, picture: GOOD }))).toMatchObject({ kind: 'picture', pictureStamp: '10-20', icon: 'code', fill: '#60A5FA', problems: [] });
    // not asked for: the picture is ignored
    expect(resolveLook(input({ entry: { picture: false }, picture: GOOD }))).toMatchObject({ kind: 'icon', pictureStamp: null });
    expect(resolveLook(input({ entry: {}, picture: GOOD }))).toMatchObject({ kind: 'icon', pictureStamp: null });
  });
  it('picture: true with a missing or invalid file falls back and says so', () => {
    expect(resolveLook(input({ entry: { picture: true }, picture: NONE }))).toMatchObject({ kind: 'icon', icon: 'palette', problems: [{ code: 'pictureMissing' }] });
    expect(resolveLook(input({ entry: { picture: true }, picture: BAD }))).toMatchObject({ kind: 'icon', problems: [{ code: 'pictureInvalid' }] });
    expect(resolveLook(input({ entry: { picture: true }, picture: null, roleDefault: CUSTOM_DEFAULT }))).toMatchObject({ kind: 'initials', problems: [{ code: 'pictureMissing' }] });
    expect(resolveLook(input({ entry: { picture: true }, picture: { exists: true, valid: true, stamp: null } })).problems).toHaveLength(1);
  });
  it('an unknown or denied icon falls back to the role default and keeps a good colour', () => {
    expect(resolveLook(input({ entry: { icon: 'cod', colour: 'lime' } }))).toMatchObject({ kind: 'icon', icon: 'palette', fill: '#A3E635', problems: [{ code: 'unknownIcon', value: 'cod' }] });
    for (const denied of ['sparkles', 'star', 'asterisk', 'badge-euro', 'map-pin-star']) {
      expect(resolveLook(input({ entry: { icon: denied } })).problems[0].code, denied).toMatch(/deniedIcon|unknownIcon/);
    }
    expect(resolveLook(input({ entry: { icon: 'sparkles' } })).problems).toEqual([{ code: 'deniedIcon', value: 'sparkles' }]);
    expect(resolveLook(input({ entry: { icon: 'badge-euro' } })).problems).toEqual([{ code: 'deniedIcon', value: 'badge-euro' }]);
    expect(resolveLook(input({ entry: { icon: 'sparkles' }, roleDefault: CUSTOM_DEFAULT }))).toMatchObject({ kind: 'initials', icon: null });
  });
  it('an invalid colour falls back to the default colour and keeps a good icon', () => {
    expect(resolveLook(input({ entry: { icon: 'code', colour: 'teal' } }))).toMatchObject({ kind: 'icon', icon: 'code', fill: '#F472B6', problems: [{ code: 'invalidColour', value: 'teal' }] });
  });
  it('carries the problems found while reading', () => {
    expect(resolveLook(input({ readProblems: [{ code: 'colourMismatch', value: 'a / b' }] })).problems).toEqual([{ code: 'colourMismatch', value: 'a / b' }]);
  });
  it('problem texts', () => {
    expect(lookProblemText({ code: 'unknownIcon', value: 'cod' })).toBe('Look problem: unknown icon "cod"');
    expect(lookProblemText({ code: 'pictureMissing' })).toContain('picture file is missing');
    expect(lookFileProblemText({ code: 'oldFileIgnored', severity: 'note' })).toBe('Old look file ignored');
    for (const c of ['unknownIcon', 'deniedIcon', 'invalidColour', 'colourMismatch', 'pictureMissing', 'pictureInvalid'] as const) expect(lookProblemText({ code: c, value: 'x' })).not.toContain('looks.problem');
  });
});

describe('sameEntry', () => {
  it('compares meaning, not spelling', () => {
    expect(sameEntry(null, null)).toBe(true);
    expect(sameEntry(null, {})).toBe(true);
    expect(sameEntry(undefined, { picture: false })).toBe(true);
    expect(sameEntry({ colour: 'blue' }, { colour: '#60a5fa' })).toBe(true);
    expect(sameEntry({ icon: 'scale-3-d' }, { icon: 'scale-3d' })).toBe(true);
    expect(sameEntry({ icon: 'code' }, { icon: 'wrench' })).toBe(false);
    expect(sameEntry({ colour: 'blue' }, null)).toBe(false);
    expect(sameEntry({ picture: true }, { picture: false })).toBe(false);
    expect(sameEntry({ colour: 'nope' }, { colour: 'NOPE' })).toBe(true);
  });
});
