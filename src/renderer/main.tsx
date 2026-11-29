import { createRoot } from 'react-dom/client';
import { App } from './App';
import { isWindows } from './platform';

// CSS drops the macOS traffic-light spacing under [data-platform='win32'].
document.documentElement.dataset.platform = isWindows() ? 'win32' : 'other';

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
