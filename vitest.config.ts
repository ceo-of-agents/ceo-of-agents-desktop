import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    environment: 'node',
    // The in-app updater is macOS only (/bin/sh script, hdiutil, ditto) and hidden on Windows: its tests cannot run there.
    exclude: process.platform === 'win32' ? [...configDefaults.exclude, 'test/system/app-update.test.ts'] : configDefaults.exclude,
  },
});
