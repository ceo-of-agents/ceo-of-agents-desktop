// @vitest-environment jsdom
// The one avatar of every surface: sizes, shapes, the fallback chain (picture, icon, initials), accessible names, the problem dot,
// the click that opens the look modal, icons that load without a flash of initials, and the picture cache.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GLYPH_SIZE, LookAvatar, type LookAvatarSize } from '../../src/renderer/LookAvatar';
import { LooksContext } from '../../src/renderer/look-context';
import { iconReady, LookIcon, lookIconNames, preloadIcons } from '../../src/renderer/look-icon';
import { clearLookPictures, loadLookPicture, lookPictureCacheSize, lookPictureKey, primeLookPicture } from '../../src/renderer/look-picture-cache';
import { COS_DEFAULT, CUSTOM_DEFAULT, resolveLook, type LooksState, type LookTarget, type ResolvedLook } from '../../src/shared/looks';
import type { CoaApi } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DEPT: LookTarget = { kind: 'department', id: 'legal' };
const lookOf = (over: Partial<Parameters<typeof resolveLook>[0]> = {}): ResolvedLook =>
  resolveLook({ subject: 'department', name: 'Nora', entry: { icon: 'scale', colour: 'steel' }, roleDefault: CUSTOM_DEFAULT, picture: null, ...over });
const pictureLook = (): ResolvedLook =>
  lookOf({ entry: { icon: 'scale', colour: 'steel', picture: true }, picture: { exists: true, valid: true, stamp: '10-20' } });
const css = (f: string) => readFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'styles', f), 'utf8');

let host: HTMLDivElement;
let root: Root;
const mount = (node: React.ReactNode) => act(() => root.render(node));
beforeAll(() => preloadIcons(['scale', 'code']));
beforeEach(() => {
  clearLookPictures();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('sizes, shapes and radius', () => {
  const sizes: LookAvatarSize[] = [96, 28, 24, 20];
  it('a department is a rounded square at every size, with the glyph at about 0.57 of the tile', () => {
    for (const size of sizes) {
      const h = renderToStaticMarkup(<LookAvatar look={lookOf()} name="Nora" size={size} target={DEPT} />);
      expect(h).toContain(`class="look-avatar sq s${size}"`);
      expect(h).toContain(`width="${GLYPH_SIZE[size]}"`);
      expect(h).toContain('stroke-width="1.75"');
    }
    expect(GLYPH_SIZE).toEqual({ 96: 56, 28: 16, 24: 14, 20: 12 });
  });
  it('the CEO and the chief of staff are circles', () => {
    for (const kind of ['ceo', 'cos'] as const) {
      const h = renderToStaticMarkup(<LookAvatar look={lookOf({ subject: kind })} name="Sam" size={28} target={{ kind }} />);
      expect(h).toContain('look-avatar ci s28');
    }
    expect(renderToStaticMarkup(<LookAvatar look={null} name="Sam" size={96} shape="circle" />)).toContain('look-avatar ci s96');
  });
  it('the fill fills the tile and the glyph colour comes from the look', () => {
    const h = renderToStaticMarkup(<LookAvatar look={lookOf({ entry: { icon: 'scale', colour: 'navy' } })} name="Nora" size={24} />);
    expect(h).toContain('background:#1E40AF;color:#F8FAFC');
  });
  it('the stylesheet gives 20 px tiles 4 px, 24 and 28 px tiles 6 px and 96 px tiles 20 px, a 1 px line border, and the attention dot', () => {
    const c = css('look.css');
    expect(c).toMatch(/\.look-avatar\.sq\.s20 \.la-face \{ border-radius: var\(--r-xs\)/);
    expect(c).toMatch(/\.look-avatar\.sq\.s24 \.la-face, \.look-avatar\.sq\.s28 \.la-face \{ border-radius: var\(--r-s\)/);
    expect(c).toMatch(/\.look-avatar\.sq\.s96 \.la-face \{ border-radius: 20px/);
    expect(c).toMatch(/\.look-avatar\.sq \.la-face \{ border: 1px solid var\(--line\)/);
    expect(c).toMatch(/\.look-avatar\.ci \.la-face \{ border-radius: 50%/);
    expect(c).toMatch(/\.la-dot \{[^}]*top: -2px; right: -2px[^}]*var\(--status-attention\)/);
    expect(c).toMatch(/button\.look-avatar:focus-visible \{ outline: var\(--focus-ring\)/);
    expect(c).toMatch(/\.look-avatar\.s(20|24|28|96) \{ width: \d+px; height: \d+px; \}/);
  });
});

describe('the fallback chain', () => {
  it('icon on the colour; initials when the look has no icon; initials of the name on neutral with no look at all', () => {
    expect(renderToStaticMarkup(<LookAvatar look={lookOf()} name="Nora" size={28} />)).toContain('<svg');
    const initials = renderToStaticMarkup(<LookAvatar look={lookOf({ entry: { colour: 'blue' } })} name="Nora Quinn" size={28} />);
    expect(initials).toContain('>NO<');
    expect(initials).not.toContain('<svg');
    const none = renderToStaticMarkup(<LookAvatar look={undefined} name="Nora Quinn" size={28} target={DEPT} />);
    expect(none).toContain('background:#1E293B');
    expect(none).toContain('>NQ<');
    const cos = renderToStaticMarkup(<LookAvatar look={lookOf({ subject: 'cos', name: 'Ada', entry: null, roleDefault: COS_DEFAULT })} name="Ada" size={28} target={{ kind: 'cos' }} />);
    expect(cos).toContain('background:#2DD4BF');
    expect(cos).toContain('>A<');
  });

  it('a picture look shows only its colour until the picture is there (no icon or initials flash), then the image clipped by the shape', () => {
    const loading = renderToStaticMarkup(
      <LooksContext.Provider value={{ orgId: 'o1', openLook: null }}>
        <LookAvatar look={pictureLook()} name="Nora" size={28} target={DEPT} />
      </LooksContext.Provider>,
    );
    expect(loading).toContain('background:#475569');
    expect(loading).not.toContain('<svg');
    expect(loading).not.toContain('<img');
    expect(loading).not.toContain('>NO<');
    primeLookPicture('o1', DEPT, '10-20', 'data:image/png;base64,AAAA');
    const shown = renderToStaticMarkup(
      <LooksContext.Provider value={{ orgId: 'o1', openLook: null }}>
        <LookAvatar look={pictureLook()} name="Nora" size={28} target={DEPT} />
      </LooksContext.Provider>,
    );
    expect(shown).toContain('<img class="la-img" src="data:image/png;base64,AAAA"');
    expect(css('look.css')).toMatch(/\.la-img \{[^}]*object-fit: cover/);
    expect(css('look.css')).toMatch(/\.la-face \{[^}]*overflow: hidden/);
  });

  it('a picture that cannot be fetched falls back to the icon, and one that fails to load does too, in the same tile', () => {
    const tree = (stamp: string) => (
      <LooksContext.Provider value={{ orgId: 'o1', openLook: null }}>
        <LookAvatar look={{ ...pictureLook(), pictureStamp: stamp }} name="Nora" size={28} target={DEPT} />
      </LooksContext.Provider>
    );
    primeLookPicture('o1', DEPT, '1-1', null);
    expect(renderToStaticMarkup(tree('1-1'))).toContain('<svg');
    primeLookPicture('o1', DEPT, '2-2', 'data:image/png;base64,BROKEN');
    mount(tree('2-2'));
    const img = host.querySelector('img')!;
    expect(img).not.toBeNull();
    const before = host.querySelector('.look-avatar')!.className;
    act(() => {
      img.dispatchEvent(new Event('error'));
    });
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('svg')).not.toBeNull();
    expect(host.querySelector('.look-avatar')!.className).toBe(before);
  });

  it('an icon that cannot be drawn falls back to the initials', () => {
    const bad = { ...lookOf(), icon: 'not-a-real-icon' };
    const h = renderToStaticMarkup(<LookAvatar look={bad} name="Nora Quinn" size={24} />);
    expect(h).toContain('>NO<');
    expect(h).not.toContain('<svg');
  });
});

describe('accessible names', () => {
  it('a plain avatar is an image named after the display name; a clickable one is a button with the same name', () => {
    const plain = renderToStaticMarkup(<LookAvatar look={lookOf()} name="Nora Quinn" size={24} />);
    expect(plain).toContain('role="img"');
    expect(plain).toContain('aria-label="Nora Quinn"');
    mount(
      <LooksContext.Provider value={{ orgId: 'o1', openLook: () => undefined }}>
        <LookAvatar look={lookOf()} name="Nora Quinn" size={24} target={DEPT} />
      </LooksContext.Provider>,
    );
    const b = host.querySelector('button')!;
    expect(b.getAttribute('aria-label')).toBe('Nora Quinn');
    expect(b.getAttribute('type')).toBe('button');
  });
});

describe('look problems', () => {
  it('a problem shows the attention dot, and its sentence is the tooltip text and the description', () => {
    const bad = lookOf({ entry: { icon: 'cod', colour: 'steel' } });
    expect(bad.problems).toEqual([{ code: 'unknownIcon', value: 'cod' }]);
    const h = renderToStaticMarkup(<LookAvatar look={bad} name="Nora" size={28} target={DEPT} />);
    expect(h).toContain('data-problem');
    expect(h).toContain('aria-description="Look problem: unknown icon &quot;cod&quot;"');
    expect(h).toContain('>NO<');
    expect(renderToStaticMarkup(<LookAvatar look={lookOf()} name="Nora" size={28} />)).not.toContain('data-problem');
  });
  it('a problem never makes the avatar inert or orange: it stays a button', () => {
    mount(
      <LooksContext.Provider value={{ orgId: 'o1', openLook: () => undefined }}>
        <LookAvatar look={lookOf({ entry: { icon: 'cod' } })} name="Nora" size={28} target={DEPT} />
      </LooksContext.Provider>,
    );
    expect(host.querySelector('button.look-avatar')).not.toBeNull();
    expect(host.querySelector('.oc-mark')).toBeNull();
  });
});

describe('opening the look', () => {
  it('a click calls openLook with the target and does not reach the parent; Enter on the focused button clicks it', () => {
    const openLook = vi.fn();
    const parent = vi.fn();
    mount(
      <LooksContext.Provider value={{ orgId: 'o1', openLook }}>
        <div onClick={parent}>
          <LookAvatar look={lookOf()} name="Nora" size={28} target={DEPT} />
          <LookAvatar look={lookOf({ subject: 'ceo' })} name="Sam" size={24} target={{ kind: 'ceo' }} tabIndex={-1} />
        </div>
      </LooksContext.Provider>,
    );
    const [dept, ceo] = [...host.querySelectorAll('button')];
    act(() => dept.click());
    expect(openLook).toHaveBeenLastCalledWith(DEPT);
    act(() => ceo.click());
    expect(openLook).toHaveBeenLastCalledWith({ kind: 'ceo' });
    expect(parent).not.toHaveBeenCalled();
    expect(ceo.getAttribute('tabindex')).toBe('-1');
    expect(dept.tabIndex).toBe(0);
  });
  it('without an app around it (no openLook) or with `plain` it is not a button', () => {
    expect(renderToStaticMarkup(<LookAvatar look={lookOf()} name="Nora" size={28} target={DEPT} />)).not.toContain('<button');
    expect(
      renderToStaticMarkup(
        <LooksContext.Provider value={{ orgId: 'o1', openLook: () => undefined }}>
          <LookAvatar look={lookOf()} name="Nora" size={28} target={DEPT} plain />
        </LooksContext.Provider>,
      ),
    ).not.toContain('<button');
  });
});

describe('icon loading', () => {
  it('an icon still loading holds its space in the colour and never shows initials; once loaded it shows the icon', async () => {
    expect(iconReady('anchor')).toBe(false);
    const look = lookOf({ entry: { icon: 'anchor', colour: 'navy' } });
    const loading = renderToStaticMarkup(<LookAvatar look={look} name="Nora Quinn" size={28} />);
    expect(loading).toContain('data-icon-loading');
    expect(loading).toContain('width:16px;height:16px');
    expect(loading).toContain('background:#1E40AF');
    expect(loading).not.toContain('>NO<');
    expect(loading).not.toContain('<svg');
    mount(<LookAvatar look={look} name="Nora Quinn" size={28} />);
    expect(host.querySelector('[data-icon-loading]')).not.toBeNull();
    await act(async () => {
      await preloadIcons(['anchor']);
    });
    expect(iconReady('anchor')).toBe(true);
    expect(host.querySelector('svg')).not.toBeNull();
    expect(host.querySelector('[data-icon-loading]')).toBeNull();
    expect(host.textContent).toBe('');
    expect(renderToStaticMarkup(<LookAvatar look={look} name="Nora Quinn" size={28} />)).toContain('<svg');
  });
  it('loads any allowed icon of the full set, skips names that are not allowed, and exposes LookIcon', async () => {
    await preloadIcons(['house', 'sparkles', 'star', 'nope', null, undefined]);
    expect(iconReady('house')).toBe(true);
    expect(iconReady('sparkles')).toBe(false);
    expect(iconReady('star')).toBe(false);
    expect(iconReady('nope')).toBe(false);
    const h = renderToStaticMarkup(<LookIcon name="house" size={20} color="#fff" />);
    expect(h).toContain('width="20"');
    expect(h).toContain('stroke="#fff"');
    expect(renderToStaticMarkup(<LookIcon name="sparkles" size={20} />)).toContain('data-icon-loading');
  });
  it('lists the icons of a looks state for preloading', () => {
    const slot = (icon: string | null) => ({ resolved: { icon } }) as unknown as LooksState['ceo'];
    const state = { ceo: slot(null), cos: slot('users'), departments: { a: slot('code'), b: slot('code'), c: slot(null) } } as unknown as LooksState;
    expect(lookIconNames(state).sort()).toEqual(['code', 'users']);
  });
});

describe('the picture cache', () => {
  it('is keyed by target and stamp: the same stamp asks once, a new stamp asks again and drops the old picture', async () => {
    const getLookPicture = vi.fn(async (_org: string, target: LookTarget) => `data:image/png;base64,${target.kind}`);
    (window as unknown as { coa: Partial<CoaApi> }).coa = { getLookPicture } as unknown as Partial<CoaApi>;
    await loadLookPicture('o1', DEPT, '1-1');
    await loadLookPicture('o1', DEPT, '1-1');
    expect(getLookPicture).toHaveBeenCalledTimes(1);
    expect(lookPictureCacheSize()).toBe(1);
    await loadLookPicture('o1', DEPT, '2-1');
    expect(getLookPicture).toHaveBeenCalledTimes(2);
    expect(lookPictureCacheSize()).toBe(1);
    await loadLookPicture('o1', { kind: 'ceo' }, '2-1');
    expect(lookPictureCacheSize()).toBe(2);
    expect(lookPictureKey('o1', DEPT, null)).toBeNull();
    expect(lookPictureKey('o1', DEPT, '2-1')).not.toBe(lookPictureKey('o1', { kind: 'department', id: 'ceo' }, '2-1'));
  });
  it('the hook fetches on mount and again when the stamp changes (a refresh from the org chart event)', async () => {
    const getLookPicture = vi.fn(async () => `data:image/png;base64,${getLookPicture.mock.calls.length}`);
    (window as unknown as { coa: Partial<CoaApi> }).coa = { getLookPicture } as unknown as Partial<CoaApi>;
    const tree = (stamp: string) => (
      <LooksContext.Provider value={{ orgId: 'o1', openLook: null }}>
        <LookAvatar look={{ ...pictureLook(), pictureStamp: stamp }} name="Nora" size={28} target={DEPT} />
      </LooksContext.Provider>
    );
    await act(async () => root.render(tree('1-1')));
    expect(host.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,1');
    await act(async () => root.render(tree('1-1')));
    expect(getLookPicture).toHaveBeenCalledTimes(1);
    await act(async () => root.render(tree('9-9')));
    expect(getLookPicture).toHaveBeenCalledTimes(2);
    expect(host.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,2');
  });
});
