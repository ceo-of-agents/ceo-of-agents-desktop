import { createRoot } from 'react-dom/client';
import { App } from './App';
import { isWindows } from './platform';
import { startUiLanguage } from './ui-language';

// CSS drops the macOS traffic-light spacing under [data-platform='win32'].
document.documentElement.dataset.platform = isWindows() ? 'win32' : 'other';

// The language is known before the first render, so no English flashes in another language.
void startUiLanguage().then(() => createRoot(document.getElementById('root') as HTMLElement).render(<App />));
