import os from 'node:os';
import path from 'node:path';
import type net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultSocketPath, PermissionBroker } from '../../src/main/claude/permissions';
import { setReporter } from '../../src/main/system/unexpected-errors';

describe('PermissionBroker socket server errors', () => {
  const broker = new PermissionBroker();
  afterEach(async () => {
    setReporter(() => undefined);
    await broker.stop();
  });

  it('reports an error of the listening server instead of letting it end the app', async () => {
    const seen: Array<[string, unknown]> = [];
    setReporter((source, error) => seen.push([source, error]));
    await broker.start(defaultSocketPath());
    const server = (broker as unknown as { server: net.Server }).server;
    const error = new Error('late');
    expect(() => server.emit('error', error)).not.toThrow();
    expect(seen).toEqual([['permission-server', error]]);
  });

  it('still rejects a start that fails', async () => {
    await expect(broker.start(path.join(os.tmpdir(), 'coa-no-such-folder', 'deeper', 's.sock'))).rejects.toThrow();
  });
});
