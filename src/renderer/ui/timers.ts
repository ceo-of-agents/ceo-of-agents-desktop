// Framework-free timer logic behind the UI primitives, so it can be tested with fake timers.

export const DELAY_LOADER_MS = 300;
export const TOOLTIP_DELAY_MS = 400;
export const TOAST_MS = 6000;

/** Hover opens a tooltip after `delay`; keyboard focus opens it at once; leaving, blur and Escape close it. */
export function createTooltipController(delay: number, onChange: (visible: boolean) => void) {
  let handle: ReturnType<typeof setTimeout> | null = null;
  let visible = false;
  const set = (v: boolean) => {
    if (v !== visible) {
      visible = v;
      onChange(v);
    }
  };
  const clear = () => {
    if (handle) clearTimeout(handle);
    handle = null;
  };
  return {
    hover() {
      if (visible || handle) return;
      handle = setTimeout(() => {
        handle = null;
        set(true);
      }, delay);
    },
    focus() {
      clear();
      set(true);
    },
    hide() {
      clear();
      set(false);
    },
    isVisible: () => visible,
  };
}
