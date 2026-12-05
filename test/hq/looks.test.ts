import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  LOOKS_PATH, MAX_LOOKS_FILE, MAX_PICTURE_FILE, PICTURE_SIZE, cleanEntry, isLookTarget, looksContextOf, parseLooks, pictureInfo, picturePath, readEntry, readLooks, readLooksSource, readPicture, removeLookEntry, removePicture, resetLook, saveLookEntry, writePicture,
  type LooksSource,
} from '../../src/main/hq/looks';
import { LOOK_ID_PATTERN, type LooksContext, type LookTarget } from '../../src/shared/looks';
import { readOrgChart } from '../../src/main/hq/org-chart';

const posixOnly = process.platform === 'win32';
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (w: number, h: number, tail = 'x'): Buffer => {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(w, 8);
  ihdr.writeUInt32BE(h, 12);
  return Buffer.concat([SIG, ihdr, Buffer.from(tail)]);
};
const PNG = png(PICTURE_SIZE, PICTURE_SIZE, 'one');
const PNG2 = png(PICTURE_SIZE, PICTURE_SIZE, 'two-longer');

const CTX: LooksContext = {
  ceoName: 'Giulia',
  cosName: 'Ada',
  departments: [
    { id: 'engineering', name: 'Max', catalogRole: 'engineering' },
    { id: 'design-brand', name: 'Lena Park', catalogRole: 'design-brand' },
    { id: 'legal', name: 'Nora', catalogRole: 'custom' },
  ],
};
const ENG: LookTarget = { kind: 'department', id: 'engineering' };
const LEGAL: LookTarget = { kind: 'department', id: 'legal' };
const CEO: LookTarget = { kind: 'ceo' };
const COS: LookTarget = { kind: 'cos' };

let tmp: string;
let hq: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-looks-'));
  hq = path.join(tmp, 'hq');
  fs.mkdirSync(path.join(hq, 'company'), { recursive: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const file = () => path.join(hq, 'company', 'looks.yaml');
const writeLooks = (text: string) => fs.writeFileSync(file(), text);
const readText = () => fs.readFileSync(file(), 'utf8');
const writeLegacy = (dept: string, text: string) => {
  fs.mkdirSync(path.join(hq, 'departments', dept), { recursive: true });
  fs.writeFileSync(path.join(hq, 'departments', dept, 'app-look.yaml'), text);
};
const tmpFiles = () => fs.readdirSync(path.join(hq, 'company')).filter((n) => n.endsWith('.tmp'));
const NONE = { expected: null };
const state = () => readLooks(hq, CTX);

describe('paths and targets', () => {
  it('pictures live at fixed paths built from the key', () => {
    expect(picturePath(CEO)).toBe('company/avatars/ceo.png');
    expect(picturePath(COS)).toBe('company/avatars/cos.png');
    expect(picturePath(ENG)).toBe('company/avatars/departments/engineering.png');
  });
  it('a department id that is not a safe id has no path', () => {
    for (const id of ['', '../x', 'a/b', 'A', '-a', 'a b', 'a.png', '__proto__', 'a\\b', 'a\0b']) {
      expect(picturePath({ kind: 'department', id }), id).toBeNull();
      expect(isLookTarget({ kind: 'department', id }), id).toBe(false);
    }
    expect(LOOK_ID_PATTERN.test('design-brand')).toBe(true);
    expect(isLookTarget({ kind: 'department', id: 1 })).toBe(false);
    expect(isLookTarget({ kind: 'nope' })).toBe(false);
    expect(isLookTarget(null)).toBe(false);
    expect(isLookTarget('ceo')).toBe(false);
    expect(isLookTarget({ kind: 'ceo' })).toBe(true);
  });
});

describe('reading company/looks.yaml', () => {
  it('no file: defaults for everyone, source none', () => {
    const s = state();
    expect(s.source).toBe('none');
    expect(s.fileProblems).toEqual([]);
    expect(s.ceo.resolved).toMatchObject({ kind: 'initials', fill: '#A78BFA', initials: 'G' });
    expect(s.cos.resolved).toMatchObject({ kind: 'initials', fill: '#2DD4BF', initials: 'A' });
    expect(s.departments.engineering.resolved).toMatchObject({ kind: 'icon', icon: 'code', fill: '#60A5FA' });
    expect(s.departments.engineering.roleDefault).toEqual({ icon: 'code', colour: 'blue' });
    expect(s.departments.legal.resolved).toMatchObject({ kind: 'initials', fill: '#1E293B', initials: 'NO' });
    expect(Object.keys(s.departments)).toEqual(['engineering', 'design-brand', 'legal']);
    expect(s.ceo.entry).toBeNull();
  });
  it('entries land on the CEO, the chief of staff and the departments, in every colour form', () => {
    writeLooks(`schema: looks/1
ceo:
  icon: user
  colour: violet-ceo
cos:
  colour: "#2dd4bf"
departments:
  engineering:
    icon: wrench
    colour: Blue
  design-brand:
    icon: pen-tool
    colour: "#6af"
  legal:
    colour: 60A5FA
`);
    const s = state();
    expect(s.source).toBe('file');
    expect(s.fileProblems).toEqual([]);
    expect(s.ceo.resolved).toMatchObject({ kind: 'icon', icon: 'user', fill: '#A78BFA' });
    expect(s.cos.resolved).toMatchObject({ kind: 'initials', fill: '#2DD4BF' });
    expect(s.departments.engineering.resolved).toMatchObject({ icon: 'wrench', fill: '#60A5FA' });
    expect(s.departments['design-brand'].resolved).toMatchObject({ icon: 'pen-tool', fill: '#66AAFF' });
    expect(s.departments.legal.resolved).toMatchObject({ kind: 'initials', fill: '#60A5FA', glyphColour: '#0F172A' });
    expect(s.departments.engineering.entry).toEqual({ icon: 'wrench', colour: 'Blue' });
    for (const slot of [s.ceo, s.cos, ...Object.values(s.departments)]) expect(slot.resolved.problems).toEqual([]);
  });
  it('color works as colour, colour wins when they differ and the entry shows a problem', () => {
    writeLooks('schema: looks/1\ndepartments:\n  engineering: {color: pink}\n  legal: {colour: blue, color: pink}\n  design-brand: {colour: blue, color: "#60a5fa"}\n');
    const s = state();
    expect(s.departments.engineering.resolved).toMatchObject({ fill: '#F472B6', problems: [] });
    expect(s.departments.legal.resolved.fill).toBe('#60A5FA');
    expect(s.departments.legal.resolved.problems).toEqual([{ code: 'colourMismatch', value: 'blue / pink' }]);
    expect(s.departments['design-brand'].resolved.problems).toEqual([]); // a name and its hex agree
  });
  it('bad icon, bad colour and a missing picture are problems of that entry only', () => {
    writeLooks('schema: looks/1\ndepartments:\n  engineering: {icon: cod, colour: purple}\n  legal: {picture: true}\n  design-brand: {icon: sparkles}\n');
    const s = state();
    expect(s.departments.engineering.resolved.problems).toEqual([{ code: 'invalidColour', value: 'purple' }, { code: 'unknownIcon', value: 'cod' }]);
    expect(s.departments.engineering.resolved).toMatchObject({ kind: 'icon', icon: 'code', fill: '#60A5FA' });
    expect(s.departments.legal.resolved.problems).toEqual([{ code: 'pictureMissing' }]);
    expect(s.departments['design-brand'].resolved.problems).toEqual([{ code: 'deniedIcon', value: 'sparkles' }]);
    expect(s.ceo.resolved.problems).toEqual([]);
  });
  it('ids that are not in org.yaml or not safe ids are ignored; unknown keys are ignored', () => {
    writeLooks('schema: looks/1\nfuture: {a: 1}\nceo: {icon: user, mood: happy}\ndepartments:\n  ghost: {icon: code}\n  "../x": {icon: code}\n  Legal: {icon: code}\n  engineering: {icon: wrench, size: big}\n');
    const s = state();
    expect(Object.keys(s.departments)).toEqual(['engineering', 'design-brand', 'legal']);
    expect(s.departments.legal.entry).toBeNull();
    expect(s.departments.engineering.entry).toEqual({ icon: 'wrench' });
    expect(s.ceo.entry).toEqual({ icon: 'user' });
    expect(s.fileProblems).toEqual([]);
  });
  it('a picture that is on and valid is the look; the stamp comes from the file', () => {
    fs.mkdirSync(path.join(hq, 'company', 'avatars', 'departments'), { recursive: true });
    fs.writeFileSync(path.join(hq, 'company', 'avatars', 'departments', 'legal.png'), PNG);
    writeLooks('schema: looks/1\ndepartments:\n  legal: {picture: true, colour: navy}\n');
    const s = state();
    const info = pictureInfo(hq, LEGAL);
    expect(info).toMatchObject({ exists: true, valid: true });
    expect(info.stamp).toMatch(/^\d+-\d+$/);
    expect(s.departments.legal.resolved).toMatchObject({ kind: 'picture', pictureStamp: info.stamp, fill: '#1E40AF', initials: 'NO' });
    // the picture exists but the entry does not ask for it
    writeLooks('schema: looks/1\n');
    expect(state().departments.legal.resolved.kind).toBe('initials');
    expect(state().departments.legal.picture.valid).toBe(true);
  });
  it('a file-level problem shows defaults everywhere: invalid YAML, unknown schema, no schema, too large, unreadable', () => {
    const defaults = JSON.stringify(readLooks(hq, CTX).departments);
    const cases: Array<[string, string]> = [
      ['schema: looks/1\ndepartments: [unclosed', 'invalidYaml'],
      ['schema: looks/2\ndepartments:\n  engineering: {icon: wrench}\n', 'unknownSchema'],
      ['departments:\n  engineering: {icon: wrench}\n', 'unknownSchema'],
      ['just text', 'unknownSchema'],
      ['', 'unknownSchema'],
      ['# only a comment\n', 'unknownSchema'],
    ];
    for (const [text, code] of cases) {
      writeLooks(text);
      const s = state();
      expect(s.fileProblems, text).toEqual([{ code, severity: 'problem' }]);
      expect(JSON.stringify(s.departments), text).toBe(defaults);
      expect(s.source).toBe('file');
    }
    writeLooks('schema: looks/1\n' + '#'.repeat(MAX_LOOKS_FILE));
    expect(state().fileProblems).toEqual([{ code: 'tooLarge', severity: 'problem' }]);
    expect(JSON.stringify(state().departments)).toBe(defaults);
    // exactly 64 KB is read
    writeLooks('schema: looks/1\n# ' + '#'.repeat(MAX_LOOKS_FILE - 'schema: looks/1\n# '.length - 1) + '\n');
    expect(fs.statSync(file()).size).toBe(MAX_LOOKS_FILE);
    expect(state().fileProblems).toEqual([]);
  });
  it('a folder where the file should be is unreadable', () => {
    fs.mkdirSync(file());
    expect(state().fileProblems).toEqual([{ code: 'unreadable', severity: 'problem' }]);
  });
  it.skipIf(posixOnly)('a link is never followed: unreadable', () => {
    fs.writeFileSync(path.join(tmp, 'elsewhere.yaml'), 'schema: looks/1\nceo: {icon: user}\n');
    fs.symlinkSync(path.join(tmp, 'elsewhere.yaml'), file());
    const s = state();
    expect(s.fileProblems).toEqual([{ code: 'unreadable', severity: 'problem' }]);
    expect(s.ceo.entry).toBeNull();
    fs.rmSync(file());
    fs.rmSync(path.join(hq, 'company'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'outside'));
    fs.writeFileSync(path.join(tmp, 'outside', 'looks.yaml'), 'schema: looks/1\nceo: {icon: user}\n');
    fs.symlinkSync(path.join(tmp, 'outside'), path.join(hq, 'company'));
    expect(state().fileProblems).toEqual([{ code: 'unreadable', severity: 'problem' }]);
  });
  it('never throws on a missing hq', () => {
    expect(readLooks(path.join(tmp, 'nope'), CTX).source).toBe('none');
  });
  it('readEntry takes own properties only and reads loose types', () => {
    expect(readEntry({ icon: 123, colour: 123456, picture: 'yes' })).toEqual({ entry: { icon: '123', colour: '123456' }, problems: [] });
    expect(readEntry({ icon: null, colour: '', picture: true })).toEqual({ entry: { picture: true }, problems: [] });
    expect(readEntry(null).entry).toBeNull();
    expect(readEntry(['x']).entry).toBeNull();
    expect(readEntry(Object.create({ icon: 'code' })).entry).toBeNull();
  });
});

describe('the old file app-look.yaml', () => {
  const LEGACY = 'version: 1\ndepartments:\n  engineering: {icon: wrench, colour: pink}\n  design-brand: {icon: pen-tool}\n';
  it('is read when there is no new file; neutral, blue and pink are the swatches of the same name', () => {
    writeLegacy('engineering', LEGACY);
    const s = state();
    expect(s.source).toBe('legacy');
    expect(s.fileProblems).toEqual([]);
    expect(s.departments.engineering.resolved).toMatchObject({ icon: 'wrench', fill: '#F472B6' });
    expect(s.departments['design-brand'].resolved).toMatchObject({ icon: 'pen-tool', fill: '#F472B6' }); // no colour: role default pink
    expect(s.departments.engineering.entry).toEqual({ icon: 'wrench', colour: 'pink' });
    for (const [c, hex] of [['neutral', '#1E293B'], ['blue', '#60A5FA'], ['pink', '#F472B6']]) {
      writeLegacy('engineering', `version: 1\ndepartments:\n  legal: {colour: ${c}}\n`);
      expect(state().departments.legal.resolved.fill).toBe(hex);
    }
  });
  it('the first department in org.yaml order that has one wins', () => {
    writeLegacy('legal', 'version: 1\ndepartments:\n  engineering: {icon: book-open}\n');
    writeLegacy('design-brand', 'version: 1\ndepartments:\n  engineering: {icon: search}\n');
    expect(state().departments.engineering.resolved.icon).toBe('search');
  });
  it('a bad legacy item is dropped, one warning list; a broken file shows defaults', () => {
    writeLegacy('engineering', 'version: 1\ndepartments:\n  engineering: {icon: sparkles}\n  legal: {colour: teal}\n  design-brand: {icon: palette}\n');
    const src = readLooksSource(hq, CTX.departments.map((d) => d.id));
    const r = parseLooks(src, CTX);
    expect(r.warnings).toHaveLength(2);
    expect(r.state.departments.engineering.entry).toBeNull();
    expect(r.state.departments['design-brand'].entry).toEqual({ icon: 'palette' });
    writeLegacy('engineering', 'version: 2\n');
    expect(state().departments.engineering.resolved).toMatchObject({ icon: 'code' });
  });
  it('with both files the new one wins and a soft note says the old one is ignored (also when the new one is broken)', () => {
    writeLegacy('engineering', LEGACY);
    writeLooks('schema: looks/1\ndepartments:\n  engineering: {icon: code}\n');
    let s = state();
    expect(s.source).toBe('file');
    expect(s.departments.engineering.resolved.icon).toBe('code');
    expect(s.fileProblems).toEqual([{ code: 'oldFileIgnored', severity: 'note' }]);
    writeLooks('schema: nope\n');
    s = state();
    expect(s.fileProblems).toEqual([{ code: 'unknownSchema', severity: 'problem' }, { code: 'oldFileIgnored', severity: 'note' }]);
  });
  it('an old file of a department id that is not a safe name is not read', () => {
    fs.mkdirSync(path.join(hq, 'departments', 'Eng'), { recursive: true });
    fs.writeFileSync(path.join(hq, 'departments', 'Eng', 'app-look.yaml'), LEGACY);
    const ctx = { ...CTX, departments: [{ id: 'Eng', name: 'E', catalogRole: 'custom' }] };
    expect(readLooks(hq, ctx).source).toBe('none');
  });
});

describe('writing one entry', () => {
  it('creates the file with schema looks/1 and one entry; custom hex is written uppercase and double-quoted', () => {
    expect(saveLookEntry(hq, CTX, ENG, { icon: 'wrench', colour: '#60a5fa' }, NONE)).toEqual({ ok: true });
    expect(readText()).toBe('schema: looks/1\ndepartments:\n  engineering:\n    icon: wrench\n    colour: "#60A5FA"\n');
    expect(tmpFiles()).toEqual([]);
    expect(state().departments.engineering.resolved).toMatchObject({ icon: 'wrench', fill: '#60A5FA' });
  });
  it('colour input forms: 60A5FA and #6af are stored as quoted #RRGGBB, a swatch name stays a plain name', () => {
    saveLookEntry(hq, CTX, ENG, { colour: '60A5FA' }, NONE);
    expect(readText()).toContain('colour: "#60A5FA"');
    saveLookEntry(hq, CTX, LEGAL, { colour: '#6af' }, { expected: null });
    expect(readText()).toContain('colour: "#66AAFF"');
    saveLookEntry(hq, CTX, COS, { colour: 'Teal-Cos' }, NONE);
    expect(readText()).toMatch(/cos:\n {2}colour: teal-cos\n/);
    saveLookEntry(hq, CTX, ENG, { colour: 'fuchsia' }, { expected: { colour: '60A5FA' } });
    expect(readText()).toMatch(/engineering:\n {4}colour: fuchsia\n/);
  });
  it('keeps comments, unknown keys, key order and the other entries', () => {
    const before = `# Looks of the org. Set by the app or by hand.
schema: looks/1
ceo:
  icon: user # the CEO
departments:
  # engineering first
  engineering:
    icon: code
    colour: blue # keep
    note: hand-written
  legal:
    picture: true
future_key: { a: 1 }
`;
    writeLooks(before);
    expect(saveLookEntry(hq, CTX, ENG, { icon: 'wrench', colour: 'pink' }, { expected: { icon: 'code', colour: 'blue' } })).toEqual({ ok: true });
    expect(readText()).toBe(before.replace('icon: code', 'icon: wrench').replace('colour: blue # keep', 'colour: pink # keep'));
  });
  it('replaces color by colour, removes fields left out, and adds a new department entry under the existing departments map', () => {
    writeLooks('schema: looks/1\ndepartments:\n  engineering:\n    icon: code\n    color: blue\n');
    saveLookEntry(hq, CTX, ENG, { colour: 'navy' }, { expected: { icon: 'code', colour: 'blue' } });
    expect(readText()).toBe('schema: looks/1\ndepartments:\n  engineering:\n    colour: navy\n');
    saveLookEntry(hq, CTX, LEGAL, { icon: 'scale', picture: false }, NONE);
    expect(readText()).toBe('schema: looks/1\ndepartments:\n  engineering:\n    colour: navy\n  legal:\n    icon: scale\n    picture: false\n');
  });
  it('a quoted colour that becomes a name loses its quotes; a plain name that becomes custom gets them', () => {
    writeLooks('schema: looks/1\ncos:\n  colour: "blue"\n');
    saveLookEntry(hq, CTX, COS, { colour: 'steel' }, { expected: { colour: 'blue' } });
    expect(readText()).toBe('schema: looks/1\ncos:\n  colour: steel\n');
    saveLookEntry(hq, CTX, COS, { colour: '#abcdef' }, { expected: { colour: 'steel' } });
    expect(readText()).toBe('schema: looks/1\ncos:\n  colour: "#ABCDEF"\n');
  });
  it('an empty `departments:` or a scalar entry is replaced, not crashed on', () => {
    writeLooks('schema: looks/1\ndepartments:\nceo: nope\n');
    expect(saveLookEntry(hq, CTX, ENG, { icon: 'code' }, NONE)).toEqual({ ok: true });
    expect(saveLookEntry(hq, CTX, CEO, { colour: 'lime' }, NONE)).toEqual({ ok: true });
    const s = state();
    expect(s.departments.engineering.entry).toEqual({ icon: 'code' });
    expect(s.ceo.entry).toEqual({ colour: 'lime' });
  });
  it('picture: true is stored with the icon and colour kept', () => {
    saveLookEntry(hq, CTX, LEGAL, { icon: 'scale', colour: 'steel', picture: true }, NONE);
    expect(readText()).toContain('picture: true');
    saveLookEntry(hq, CTX, LEGAL, { icon: 'scale', colour: 'steel', picture: false }, { expected: { icon: 'scale', colour: 'steel', picture: true } });
    expect(state().departments.legal.entry).toEqual({ icon: 'scale', colour: 'steel', picture: false });
  });
  it('refuses an entry that is not valid: unknown, denied or deprecated icon, bad colour, wrong types', () => {
    for (const entry of [{ icon: 'cod' }, { icon: 'sparkles' }, { icon: 'star' }, { icon: 'badge-euro' }, { colour: 'purple' }, { colour: '#12' }, { colour: 5 }, { picture: 'yes' }, { icon: 3 }, null, 'x', ['a']]) {
      expect(saveLookEntry(hq, CTX, ENG, entry as never, NONE), JSON.stringify(entry)).toEqual({ ok: false, error: 'invalidEntry' });
    }
    expect(fs.existsSync(file())).toBe(false);
    expect(cleanEntry({ icon: 'scale-3-d' })).toEqual({ icon: 'scale-3-d' });
  });
  it('refuses a target that is not a department of the org or not a safe id', () => {
    for (const target of [{ kind: 'department', id: 'ghost' }, { kind: 'department', id: '../x' }, { kind: 'department', id: 'Legal' }, { kind: 'nope' }, null] as never[]) {
      expect(saveLookEntry(hq, CTX, target, { icon: 'code' }, NONE)).toEqual({ ok: false, error: 'unknownTarget' });
    }
    expect(fs.existsSync(file())).toBe(false);
  });
  it('refuses to overwrite a file it cannot use; the file stays as it was', () => {
    for (const [text, error] of [['departments: [unclosed', 'fileProblem'], ['schema: looks/9\n', 'fileProblem'], ['', 'fileProblem'], ['- a\n- b\n', 'fileProblem'], ['schema: looks/1\n' + '#'.repeat(MAX_LOOKS_FILE), 'tooLarge']] as const) {
      writeLooks(text);
      expect(saveLookEntry(hq, CTX, ENG, { icon: 'code' }, { expected: null, force: true }), text).toEqual({ ok: false, error });
      expect(readText()).toBe(text);
    }
  });
  it('refuses a save that would make the file over 64 KB', () => {
    writeLooks('schema: looks/1\n# ' + '#'.repeat(MAX_LOOKS_FILE - 40) + '\n');
    const before = readText();
    expect(saveLookEntry(hq, CTX, ENG, { icon: 'code', colour: 'blue', picture: true }, NONE)).toEqual({ ok: false, error: 'tooLarge' });
    expect(readText()).toBe(before);
  });
  it('rejects bad options', () => {
    for (const opts of [undefined, null, 'x', { expected: 'x' }, { expected: [] }] as never[]) {
      expect(saveLookEntry(hq, CTX, ENG, { icon: 'code' }, opts)).toEqual({ ok: false, error: 'writeFailed' });
    }
  });
  it('writes atomically: a failed rename leaves the old file and no temporary file', () => {
    writeLooks('schema: looks/1\nceo: {icon: user}\n');
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw new Error('boom');
    });
    expect(saveLookEntry(hq, CTX, ENG, { icon: 'code' }, NONE)).toEqual({ ok: false, error: 'writeFailed' });
    vi.restoreAllMocks();
    expect(readText()).toBe('schema: looks/1\nceo: {icon: user}\n');
    expect(tmpFiles()).toEqual([]);
  });
  it('writes through a temporary file next to the target and renames it', () => {
    const rename = vi.spyOn(fs, 'renameSync');
    saveLookEntry(hq, CTX, ENG, { icon: 'code' }, NONE);
    expect(rename).toHaveBeenCalledTimes(1);
    const [from, to] = rename.mock.calls[0] as [string, string];
    expect(path.dirname(from)).toBe(path.dirname(to));
    expect(path.basename(from)).toMatch(/^looks\.yaml\..*\.tmp$/);
    expect(path.basename(to)).toBe('looks.yaml');
  });
  it('creates company/ when it is missing', () => {
    fs.rmSync(path.join(hq, 'company'), { recursive: true });
    expect(saveLookEntry(hq, CTX, CEO, { colour: 'lime' }, NONE)).toEqual({ ok: true });
    expect(fs.existsSync(file())).toBe(true);
  });
  it.skipIf(posixOnly)('refuses a link: company/looks.yaml as a link, company as a link; nothing is written outside', () => {
    const outside = path.join(tmp, 'outside.yaml');
    fs.writeFileSync(outside, 'schema: looks/1\n');
    fs.symlinkSync(outside, file());
    expect(saveLookEntry(hq, CTX, ENG, { icon: 'code' }, NONE).ok).toBe(false);
    expect(fs.readFileSync(outside, 'utf8')).toBe('schema: looks/1\n');
    fs.rmSync(file());
    fs.rmSync(path.join(hq, 'company'), { recursive: true });
    const dir = path.join(tmp, 'outdir');
    fs.mkdirSync(dir);
    fs.symlinkSync(dir, path.join(hq, 'company'));
    expect(saveLookEntry(hq, CTX, ENG, { icon: 'code' }, NONE)).toEqual({ ok: false, error: 'writeFailed' });
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});

describe('first save with only the old file', () => {
  const LEGACY = 'version: 1\ndepartments:\n  engineering: {icon: wrench, colour: blue}\n  design-brand: {icon: pen-tool}\n  legal: {icon: scale, colour: neutral}\n';
  it('writes company/looks.yaml with all old entries plus the edit and leaves the old file', () => {
    writeLegacy('engineering', LEGACY);
    const old = fs.readFileSync(path.join(hq, 'departments', 'engineering', 'app-look.yaml'), 'utf8');
    // the editor started from the old entry: it is the expected value
    expect(saveLookEntry(hq, CTX, { kind: 'department', id: 'design-brand' }, { icon: 'brush', colour: 'plum' }, { expected: { icon: 'pen-tool' } })).toEqual({ ok: true });
    expect(readText()).toBe('schema: looks/1\ndepartments:\n  engineering:\n    icon: wrench\n    colour: blue\n  design-brand:\n    icon: brush\n    colour: plum\n  legal:\n    icon: scale\n    colour: neutral\n');
    expect(fs.readFileSync(path.join(hq, 'departments', 'engineering', 'app-look.yaml'), 'utf8')).toBe(old);
    const s = state();
    expect(s.source).toBe('file');
    expect(s.fileProblems).toEqual([{ code: 'oldFileIgnored', severity: 'note' }]);
  });
  it('an edit of the CEO carries the old department entries too', () => {
    writeLegacy('engineering', LEGACY);
    saveLookEntry(hq, CTX, CEO, { colour: 'lime' }, NONE);
    const s = state();
    expect(s.departments.engineering.entry).toEqual({ icon: 'wrench', colour: 'blue' });
    expect(s.ceo.entry).toEqual({ colour: 'lime' });
  });
  it('the conflict check compares with the old entry when there is no new file', () => {
    writeLegacy('engineering', LEGACY);
    const r = saveLookEntry(hq, CTX, ENG, { icon: 'code' }, NONE);
    expect(r).toEqual({ ok: false, error: 'conflict', current: { icon: 'wrench', colour: 'blue' } });
    expect(fs.existsSync(file())).toBe(false);
  });
});

describe('conflicts', () => {
  beforeEach(() => writeLooks('schema: looks/1\ndepartments:\n  engineering: {icon: code, colour: blue}\n  legal: {icon: scale}\n'));

  it('saving changes only the edited entry when the other entries changed on disk meanwhile', () => {
    // the modal for engineering started from {code, blue}; legal was changed by someone else since
    writeLooks(readText().replace('icon: scale', 'icon: gavel'));
    expect(saveLookEntry(hq, CTX, ENG, { icon: 'wrench', colour: 'blue' }, { expected: { icon: 'code', colour: 'blue' } })).toEqual({ ok: true });
    const s = state();
    expect(s.departments.engineering.entry).toEqual({ icon: 'wrench', colour: 'blue' });
    expect(s.departments.legal.entry).toEqual({ icon: 'gavel' });
  });
  it('the same entry changed on disk: conflict with the disk entry, nothing written', () => {
    const before = readText();
    const r = saveLookEntry(hq, CTX, ENG, { icon: 'wrench' }, { expected: { icon: 'code', colour: 'pink' } });
    expect(r).toEqual({ ok: false, error: 'conflict', current: { icon: 'code', colour: 'blue' } });
    expect(readText()).toBe(before);
  });
  it('an entry that appeared after the editor saw none is a conflict; one that disappeared too', () => {
    expect(saveLookEntry(hq, CTX, ENG, { icon: 'wrench' }, NONE)).toMatchObject({ ok: false, error: 'conflict' });
    expect(saveLookEntry(hq, CTX, COS, { colour: 'lime' }, { expected: { colour: 'blue' } })).toEqual({ ok: false, error: 'conflict', current: null });
  });
  it('force writes over the other change', () => {
    expect(saveLookEntry(hq, CTX, ENG, { icon: 'wrench' }, { expected: { icon: 'x' }, force: true })).toEqual({ ok: true });
    expect(state().departments.engineering.entry).toEqual({ icon: 'wrench' });
  });
  it('the same meaning in another spelling is no conflict (name and hex, alias and name, picture false and missing)', () => {
    expect(saveLookEntry(hq, CTX, ENG, { icon: 'wrench' }, { expected: { icon: 'code', colour: '#60a5fa', picture: false } })).toEqual({ ok: true });
  });
  it('reset and remove are checked the same way', () => {
    expect(removeLookEntry(hq, CTX, ENG, { expected: { icon: 'nope' } })).toMatchObject({ ok: false, error: 'conflict' });
    expect(resetLook(hq, CTX, ENG, { expected: { icon: 'nope' } })).toMatchObject({ ok: false, error: 'conflict' });
    expect(state().departments.engineering.entry).not.toBeNull();
  });
});

describe('removing an entry and reset', () => {
  it('removes only that entry and keeps comments', () => {
    writeLooks('# top\nschema: looks/1\ndepartments:\n  engineering: {icon: code}\n  # legal note\n  legal:\n    icon: scale\n');
    expect(removeLookEntry(hq, CTX, ENG, { expected: { icon: 'code' } })).toEqual({ ok: true });
    expect(readText()).toBe('# top\nschema: looks/1\ndepartments:\n  # legal note\n  legal:\n    icon: scale\n');
    expect(removeLookEntry(hq, CTX, ENG, { expected: null })).toEqual({ ok: true }); // already gone: fine
  });
  it('saving an entry with no field removes it', () => {
    writeLooks('schema: looks/1\nceo:\n  icon: user\n');
    expect(saveLookEntry(hq, CTX, CEO, {}, { expected: { icon: 'user' } })).toEqual({ ok: true });
    expect(state().ceo.entry).toBeNull();
  });
  it('reset removes the entry and deletes the picture file', () => {
    fs.mkdirSync(path.join(hq, 'company', 'avatars', 'departments'), { recursive: true });
    const pic = path.join(hq, 'company', 'avatars', 'departments', 'legal.png');
    fs.writeFileSync(pic, PNG);
    writeLooks('schema: looks/1\ndepartments:\n  legal: {picture: true, icon: scale}\n');
    expect(resetLook(hq, CTX, LEGAL, { expected: { picture: true, icon: 'scale' } })).toEqual({ ok: true });
    expect(fs.existsSync(pic)).toBe(false);
    const s = state();
    expect(s.departments.legal.entry).toBeNull();
    expect(s.departments.legal.resolved.kind).toBe('initials');
    expect(resetLook(hq, CTX, LEGAL, NONE)).toEqual({ ok: true }); // nothing left: still fine
  });
  it('reset with only the old file carries the other old entries over', () => {
    writeLegacy('engineering', 'version: 1\ndepartments:\n  engineering: {icon: wrench}\n  legal: {icon: scale}\n');
    expect(resetLook(hq, CTX, ENG, { expected: { icon: 'wrench' } })).toEqual({ ok: true });
    expect(readText()).toBe('schema: looks/1\ndepartments:\n  legal:\n    icon: scale\n');
  });
});

describe('pictures', () => {
  const dir = () => path.join(hq, 'company', 'avatars');
  const stored = (t: LookTarget) => path.join(hq, picturePath(t)!);

  it('writes a 256 x 256 PNG at the fixed path, creating the folders, atomically', () => {
    expect(writePicture(hq, CTX, CEO, PNG)).toEqual({ ok: true });
    expect(writePicture(hq, CTX, COS, PNG)).toEqual({ ok: true });
    expect(writePicture(hq, CTX, ENG, PNG)).toEqual({ ok: true });
    expect(fs.readFileSync(stored(CEO)).equals(PNG)).toBe(true);
    expect(fs.readdirSync(dir()).sort()).toEqual(['ceo.png', 'cos.png', 'departments']);
    expect(fs.readdirSync(path.join(dir(), 'departments'))).toEqual(['engineering.png']);
    expect(writePicture(hq, CTX, ENG, PNG2)).toEqual({ ok: true });
    expect(fs.readFileSync(stored(ENG)).equals(PNG2)).toBe(true);
    expect(fs.readdirSync(path.join(dir(), 'departments'))).toEqual(['engineering.png']);
  });
  it('checks the bytes: signature, exact size, at most 1 MB, not empty', () => {
    expect(writePicture(hq, CTX, CEO, Buffer.from('not a png'))).toEqual({ ok: false, error: 'unsupported' });
    expect(writePicture(hq, CTX, CEO, Buffer.alloc(0))).toEqual({ ok: false, error: 'unsupported' });
    expect(writePicture(hq, CTX, CEO, 'x' as never)).toEqual({ ok: false, error: 'unsupported' });
    expect(writePicture(hq, CTX, CEO, png(255, 256))).toEqual({ ok: false, error: 'unsupported' });
    expect(writePicture(hq, CTX, CEO, png(512, 512))).toEqual({ ok: false, error: 'unsupported' });
    expect(writePicture(hq, CTX, CEO, png(PICTURE_SIZE, PICTURE_SIZE, 'x'.repeat(MAX_PICTURE_FILE)))).toEqual({ ok: false, error: 'tooLarge' });
    const exactly = png(PICTURE_SIZE, PICTURE_SIZE, '');
    expect(writePicture(hq, CTX, CEO, Buffer.concat([exactly, Buffer.alloc(MAX_PICTURE_FILE - exactly.length)]))).toEqual({ ok: true });
    expect(fs.existsSync(dir())).toBe(true);
    expect(MAX_PICTURE_FILE).toBe(1024 * 1024);
    expect(PICTURE_SIZE).toBe(256);
  });
  it('only for the CEO, the chief of staff and a department of the org', () => {
    for (const t of [{ kind: 'department', id: 'ghost' }, { kind: 'department', id: '../x' }, { kind: 'nope' }] as never[]) {
      expect(writePicture(hq, CTX, t, PNG)).toEqual({ ok: false, error: 'writeFailed' });
      expect(removePicture(hq, CTX, t)).toEqual({ ok: false });
    }
    expect(fs.existsSync(dir())).toBe(false);
  });
  it('checks a picture for display: exists, PNG, 256 x 256, at most 1 MB; the stamp is mtime and size', () => {
    expect(pictureInfo(hq, CEO)).toEqual({ exists: false, valid: false, stamp: null });
    expect(readPicture(hq, CEO)).toBeNull();
    writePicture(hq, CTX, CEO, PNG);
    const info = pictureInfo(hq, CEO);
    expect(info).toMatchObject({ exists: true, valid: true });
    const st = fs.statSync(stored(CEO));
    expect(info.stamp).toBe(`${Math.round(st.mtimeMs)}-${st.size}`);
    expect(readPicture(hq, CEO)).toBe(`data:image/png;base64,${PNG.toString('base64')}`);
    // the stamp changes when the file does
    fs.writeFileSync(stored(CEO), PNG2);
    expect(pictureInfo(hq, CEO).stamp).not.toBe(info.stamp);
    for (const bad of [Buffer.from('plain text'), png(100, 100), png(256, 255), Buffer.concat([png(256, 256, ''), Buffer.alloc(MAX_PICTURE_FILE)])]) {
      fs.writeFileSync(stored(CEO), bad);
      expect(pictureInfo(hq, CEO)).toEqual({ exists: true, valid: false, stamp: null });
      expect(readPicture(hq, CEO)).toBeNull();
    }
    fs.writeFileSync(stored(CEO), Buffer.alloc(0));
    expect(pictureInfo(hq, CEO)).toEqual({ exists: true, valid: false, stamp: null });
  });
  it('removes the file; a missing file or folder counts as done; a folder in its place is refused', () => {
    expect(removePicture(hq, CTX, ENG)).toEqual({ ok: true });
    writePicture(hq, CTX, ENG, PNG);
    expect(removePicture(hq, CTX, ENG)).toEqual({ ok: true });
    expect(fs.existsSync(stored(ENG))).toBe(false);
    fs.mkdirSync(stored(ENG));
    expect(removePicture(hq, CTX, ENG)).toEqual({ ok: false });
    expect(fs.existsSync(stored(ENG))).toBe(true);
  });
  it('a picture file the entry asks for but that is invalid is a problem on the tile', () => {
    fs.mkdirSync(path.join(dir(), 'departments'), { recursive: true });
    fs.writeFileSync(stored(LEGAL), png(10, 10));
    writeLooks('schema: looks/1\ndepartments:\n  legal: {picture: true}\n');
    expect(state().departments.legal.resolved).toMatchObject({ kind: 'initials', problems: [{ code: 'pictureInvalid' }] });
  });
  it.skipIf(posixOnly)('never follows a link: a link as the file, as avatars/ or as company/avatars/departments', () => {
    const outside = path.join(tmp, 'outside.png');
    fs.writeFileSync(outside, PNG);
    fs.mkdirSync(path.join(dir(), 'departments'), { recursive: true });
    fs.symlinkSync(outside, stored(ENG));
    expect(writePicture(hq, CTX, ENG, PNG2)).toEqual({ ok: false, error: 'writeFailed' });
    expect(fs.readFileSync(outside).equals(PNG)).toBe(true);
    expect(pictureInfo(hq, ENG)).toMatchObject({ valid: false, stamp: null });
    expect(readPicture(hq, ENG)).toBeNull();
    expect(removePicture(hq, CTX, ENG)).toEqual({ ok: false });
    expect(fs.existsSync(outside)).toBe(true);
    fs.rmSync(path.join(dir(), 'departments'), { recursive: true });
    const outdir = path.join(tmp, 'outdir');
    fs.mkdirSync(outdir);
    fs.symlinkSync(outdir, path.join(dir(), 'departments'));
    expect(writePicture(hq, CTX, LEGAL, PNG)).toEqual({ ok: false, error: 'writeFailed' });
    expect(fs.readdirSync(outdir)).toEqual([]);
    fs.rmSync(dir(), { recursive: true });
    fs.symlinkSync(outdir, dir());
    expect(writePicture(hq, CTX, CEO, PNG)).toEqual({ ok: false, error: 'writeFailed' });
    expect(fs.readdirSync(outdir)).toEqual([]);
  });
  it.skipIf(posixOnly)('a FIFO in place of the file is not read and does not hang', () => {
    fs.mkdirSync(dir(), { recursive: true });
    execFileSync('mkfifo', [stored(CEO)]);
    expect(pictureInfo(hq, CEO)).toMatchObject({ valid: false });
    expect(readPicture(hq, CEO)).toBeNull();
  });
});

describe('the chart carries the looks read from the hq', () => {
  it('readOrgChart: resolved looks, pictures and the context names', () => {
    fs.writeFileSync(path.join(hq, 'org.yaml'), 'ceo:\n  display_name: Giulia\ncos:\n  display_name: Ada\ndepartments:\n  - {id: engineering, agent: max, display_name: Max, from_catalog: engineering}\n  - {id: legal, agent: nora, display_name: Nora}\n');
    writeLooks('schema: looks/1\nceo: {colour: lime}\ndepartments:\n  legal: {picture: true}\n');
    writePicture(hq, CTX, LEGAL, PNG);
    const c = readOrgChart(hq);
    expect(c.looks.ceo.resolved).toMatchObject({ fill: '#A3E635', initials: 'G' });
    expect(c.looks.cos.resolved.initials).toBe('A');
    expect(c.departments.map((d) => d.look.kind)).toEqual(['icon', 'picture']);
    expect(c.departments[1].look.pictureStamp).toBe(c.looks.departments.legal.picture.stamp);
    const ctx = looksContextOf(c);
    expect(ctx.departments).toEqual([{ id: 'engineering', name: 'Max', catalogRole: 'engineering' }, { id: 'legal', name: 'Nora', catalogRole: '' }]);
    expect(() => structuredClone(c)).not.toThrow();
  });
  it('LOOKS_PATH is the documented one', () => {
    expect(LOOKS_PATH).toBe('company/looks.yaml');
  });
  it('source of a missing hq is empty', () => {
    const src: LooksSource = readLooksSource(path.join(tmp, 'nope'), ['legal']);
    expect(src.looks).toBeNull();
    expect(src.legacy).toBeNull();
  });
});
