import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { colourToStore, glyphOn, hueHint, normaliseHex, parseColour, SWATCHES } from '../../shared/looks';
import { contrastText, hueHintText } from '../../shared/look-texts';
import { t } from '../../shared/strings';
import { handleOffset, hexToHsl, hslToHex, wheelPoint, type Hsl } from './colour-math';

const HUE_STEP = 5;
const SAT_STEP = 5;

function Swatches({ value, onPick }: { value: string; onPick(colour: string): void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIdx = SWATCHES.findIndex((s) => s.hex === value);
  const active = selectedIdx >= 0 ? selectedIdx : 0;
  const move = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = (active + d + SWATCHES.length) % SWATCHES.length;
    onPick(SWATCHES[next].name);
    refs.current[next]?.focus();
  };
  return (
    <div className="look-swatches" role="radiogroup" aria-label={t('looks.colour.swatches')} onKeyDown={move}>
      {SWATCHES.map((s, i) => (
        <button
          key={s.name}
          ref={(el) => { refs.current[i] = el; }}
          type="button"
          role="radio"
          aria-checked={i === selectedIdx}
          aria-label={s.name}
          title={s.name}
          tabIndex={i === active ? 0 : -1}
          className="look-swatch"
          style={{ background: s.hex, color: glyphOn(s.hex).colour }}
          onClick={() => onPick(s.name)}
        >
          {i === selectedIdx && (
            <svg className="look-swatch-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
          )}
          <span className="look-swatch-label">{s.name}</span>
        </button>
      ))}
    </div>
  );
}

function Wheel({ hsl, hex, onChange }: { hsl: Hsl; hex: string; onChange(next: Hsl): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const at = (e: PointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const radius = r.width / 2;
    const p = wheelPoint(e.clientX - (r.left + radius), e.clientY - (r.top + radius), radius);
    onChange({ ...hsl, h: p.h, s: p.s });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const k = e.key;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(k)) return;
    e.preventDefault();
    const sign = k === 'ArrowRight' || k === 'ArrowUp' ? 1 : -1;
    if (e.shiftKey) onChange({ ...hsl, s: Math.min(100, Math.max(0, hsl.s + sign * SAT_STEP)) });
    else onChange({ ...hsl, h: (hsl.h + sign * HUE_STEP + 360) % 360 });
  };
  const off = handleOffset(hsl.h, hsl.s);
  return (
    <div
      ref={ref}
      className="look-wheel"
      role="slider"
      tabIndex={0}
      aria-label={t('looks.colour.wheel')}
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={Math.round(hsl.h)}
      aria-valuetext={hex}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        dragging.current = true;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* no capture (tests) */ }
        at(e);
      }}
      onPointerMove={(e) => dragging.current && at(e)}
      onPointerUp={() => { dragging.current = false; }}
      onPointerCancel={() => { dragging.current = false; }}
    >
      <span className="look-wheel-handle" style={{ left: `${50 + off.x * 50}%`, top: `${50 + off.y * 50}%`, background: hex }} />
    </div>
  );
}

/** The 10 swatches, a custom colour (wheel, lightness, hex), the icon contrast and the hue hint. `value` is the effective `#RRGGBB`; `onPick` gets a swatch name or `#RRGGBB`. */
export function ColourTab({ value, onPick, onInvalid }: { value: string; onPick(colour: string): void; onInvalid(invalid: boolean): void }) {
  const [hexText, setHexText] = useState(value);
  const [touched, setTouched] = useState(false);
  const [hsl, setHsl] = useState<Hsl>(() => hexToHsl(value));
  const invalid = normaliseHex(hexText) === null;

  useEffect(() => { onInvalid(invalid); }, [invalid, onInvalid]);
  useEffect(() => () => onInvalid(false), [onInvalid]);
  // The colour changed from outside the field (a swatch): follow it.
  useEffect(() => {
    if (normaliseHex(hexText) !== value) {
      setHexText(value);
      setTouched(false);
    }
    if (hslToHex(hsl) !== value) setHsl(hexToHsl(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const apply = (next: Hsl) => {
    setHsl(next);
    const hex = hslToHex(next);
    const store = colourToStore(hex);
    if (store) onPick(store);
  };
  const commit = () => {
    setTouched(true);
    const n = normaliseHex(hexText);
    if (!n) return;
    setHexText(n);
    const store = colourToStore(n);
    if (store) onPick(store);
  };
  const glyph = glyphOn(parseColour(value) ?? value);
  const hint = hueHint(value);

  return (
    <div className="look-tab-body">
      <Swatches value={value} onPick={onPick} />
      <div className="look-sub">{t('looks.colour.custom')}</div>
      <div className="look-custom">
        <Wheel hsl={hsl} hex={value} onChange={apply} />
        <div className="look-custom-side">
          <input
            className="look-lightness"
            type="range"
            min={0}
            max={100}
            step={2}
            value={Math.round(hsl.l)}
            aria-label={t('looks.colour.lightness')}
            aria-valuetext={value}
            style={{ background: `linear-gradient(to right, #000, ${hslToHex({ ...hsl, l: 50 })}, #fff)` }}
            onChange={(e) => apply({ ...hsl, l: Number(e.target.value) })}
          />
          <input
            className={`input look-hex${invalid && touched ? ' invalid' : ''}`}
            type="text"
            aria-label={t('looks.colour.hex')}
            aria-invalid={invalid}
            aria-describedby={invalid && touched ? 'look-hex-error' : undefined}
            spellCheck={false}
            autoComplete="off"
            value={hexText}
            onChange={(e) => {
              setHexText(e.target.value);
              const n = normaliseHex(e.target.value);
              const store = n ? colourToStore(n) : null;
              if (store) onPick(store);
            }}
            onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
          />
          {invalid && touched && <p id="look-hex-error" className="look-hex-error" role="alert">{t('looks.colour.hexError')}</p>}
        </div>
      </div>
      <p className="look-contrast muted">{contrastText(glyph.contrast)}</p>
      {hint && <p className="look-hint muted">{hueHintText(hint)}</p>}
    </div>
  );
}
