import type { Runner } from '../mac-signing.mjs';

export const SECRETS: string[];
export const INTERMEDIATE: { url: string; sha256: string };
export function missingSecrets(env: Record<string, string | undefined>): string[];
export function parseKeychains(output: string): string[];
export function prepare(options: {
  env: Record<string, string | undefined>;
  dryRun?: boolean;
  runner?: Runner;
  fetchFile?: (url: string) => Promise<Buffer>;
}): Promise<Record<string, string>>;
export function cleanup(options: { env: Record<string, string | undefined>; runner?: Runner }): void;
