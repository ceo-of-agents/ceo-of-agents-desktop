// Second renderer script (dist/renderer/icon-set.js): the whole Lucide icon set, kept out of renderer.js and injected by
// `look-icon.ts` the first time an icon is needed. It only publishes the loaders on a window global.
import { dynamicIconImports } from 'lucide-react/dynamic';

declare global {
  interface Window {
    __coaIconSet?: Record<string, () => Promise<unknown>>;
  }
}

window.__coaIconSet = dynamicIconImports as unknown as Record<string, () => Promise<unknown>>;
