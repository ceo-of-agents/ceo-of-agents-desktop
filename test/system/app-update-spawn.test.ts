import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultSpawner } from '../../src/main/system/app-update';

describe('the install helper', () => {
  afterEach(() => vi.restoreAllMocks());

  it('only logs when it cannot be started', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    defaultSpawner('/no/such/shell', []);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('app update: could not start the installer', expect.objectContaining({ code: 'ENOENT' })));
  });
});
