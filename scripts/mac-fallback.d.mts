import type { Runner, Signing } from './mac-signing.mjs';

export const REPO: string;
export function parseReleaseArgs(argv: string[]): { upload: boolean; yes: boolean };
export function isOfficialRemote(url: string): boolean;
export function remoteTagCommit(output: string, tag: string): string | null;
export function releaseState(output: string, tag: string): 'none' | 'draft';
export function releasesOf(tag: string, runner?: Runner): 'none' | 'draft';
export function claudeDirs(home?: string): string[];
export function preconditions(options: {
  upload?: boolean;
  version: string;
  platform?: string;
  arch?: string;
  env?: Record<string, string | undefined>;
  runner?: Runner;
  teamId?: string | null;
}): { tag: string; signing: Signing | null };
