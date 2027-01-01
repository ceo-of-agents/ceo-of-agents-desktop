// Fakes for the installs of missing requirements: no network, no process, no installer. Files go to a temp folder of the test.
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type { Runner, RunResult } from '../../src/main/system/exec';
import type { Hop } from '../../src/main/system/verified-download';
import { ok } from './helpers';

export const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

export interface Answer {
  status?: number;
  location?: string;
  body?: string | Buffer | Buffer[];
  /** The request fails with this error. */
  error?: Error;
  /** The body never ends after its chunks. */
  hang?: boolean;
}

export function fakeHop(answers: Record<string, Answer>): { hop: Hop; asked: string[] } {
  const asked: string[] = [];
  const hop: Hop = async (url) => {
    asked.push(url.href);
    const a = answers[url.href];
    if (!a) throw new Error(`unexpected address ${url.href}`);
    if (a.error) throw a.error;
    const chunks = a.body === undefined ? [] : Array.isArray(a.body) ? a.body : [Buffer.from(a.body)];
    return {
      status: a.status ?? 200,
      location: a.location ?? null,
      body: (async function* () {
        yield* chunks;
        if (a.hang) await new Promise(() => undefined);
      })(),
      close: () => undefined,
    };
  };
  return { hop, asked };
}

export interface Spawned {
  file: string;
  args: string[];
  opts: SpawnOptions;
  child: ChildProcess & { killed: boolean };
  end(code: number, output?: string): void;
}

/** `onSpawn` decides when the child ends; without it the child runs until the test ends it. */
export function fakeSpawner(onSpawn?: (s: Spawned) => void) {
  const spawned: Spawned[] = [];
  const spawner = (file: string, args: string[], opts: SpawnOptions): ChildProcess => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), killed: false, unref: () => undefined });
    const typed = child as unknown as ChildProcess & { killed: boolean };
    child.on('error', () => undefined);
    Object.assign(child, {
      kill: () => {
        child.killed = true;
        queueMicrotask(() => child.emit('close', null));
        return true;
      },
    });
    const s: Spawned = {
      file,
      args,
      opts,
      child: typed,
      end: (code, output) => {
        // Kept output goes to a file of the installer's folder, not to a pipe.
        if (output && Array.isArray(opts.stdio) && typeof opts.stdio[1] === 'number') fs.appendFileSync(path.join(String(opts.cwd), 'installer.log'), output);
        child.emit('exit', code);
        child.emit('close', code);
      },
    };
    spawned.push(s);
    if (onSpawn) setImmediate(() => onSpawn(s));
    return typed;
  };
  return { spawner, spawned };
}

export function fakeRunner(handler: (cmd: string, args: string[], env?: NodeJS.ProcessEnv) => RunResult | undefined) {
  const calls: Array<{ cmd: string; args: string[]; env?: NodeJS.ProcessEnv }> = [];
  const runner: Runner = async (cmd, args, opts) => {
    calls.push({ cmd, args, env: opts?.env });
    return handler(cmd, args, opts?.env) ?? ok();
  };
  return { runner, calls };
}
