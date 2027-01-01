import { configDefaults, defineConfig } from 'vitest/config';
import { localesVitePlugin } from './scripts/locales-plugin.mjs';

export default defineConfig({
  plugins: [localesVitePlugin()],
  test: {
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    environment: 'node',
    setupFiles: ['test/setup/git-config.ts', 'test/setup/jsdom-document-order.ts', 'test/setup/jsdom-css-escape.ts'],
    // The in-app updater is macOS only (/bin/sh script, hdiutil, ditto) and hidden on Windows: its tests cannot run there.
    exclude: process.platform === 'win32' ? [...configDefaults.exclude, 'test/system/app-update.test.ts'] : configDefaults.exclude,
  },
});
