import { describe, expect, it } from 'vitest';
import { classifyGitFailure } from '../../src/main/git/sync-problem';

const https = "fatal: unable to access 'https://github.com/acme/hq.git/': ";

describe('classifyGitFailure (git and ssh messages in English)', () => {
  it.each([
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    "remote: Invalid username or password.\nfatal: Authentication failed for 'https://github.com/acme/hq.git/'",
    'remote: Invalid username or token. Password authentication is not supported for Git operations.',
    'remote: Support for password authentication was removed on August 13, 2021.',
    'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.',
  ])('sign-in: %s', (text) => expect(classifyGitFailure(text)).toBe('signIn'));

  it.each([
    `remote: Permission to acme/hq.git denied to someone.\n${https}The requested URL returned error: 403`,
    "remote: Repository not found.\nfatal: repository 'https://github.com/acme/hq.git/' not found",
    'ERROR: Permission to acme/hq.git denied to someone.\nfatal: Could not read from remote repository.',
    'ERROR: Repository not found.\nfatal: Could not read from remote repository.',
    'remote: Write access to repository not granted.',
  ])('no permission: %s', (text) => expect(classifyGitFailure(text)).toBe('permission'));

  it.each([
    `${https}Could not resolve host: github.com`,
    `${https}Failed to connect to github.com port 443 after 75004 ms: Couldn't connect to server`,
    `${https}LibreSSL SSL_connect: SSL_ERROR_SYSCALL in connection to github.com:443`,
    'ssh: Could not resolve hostname github.com: nodename nor servname provided, or not known\nfatal: Could not read from remote repository.',
    'ssh: connect to host github.com port 22: Operation timed out\nfatal: Could not read from remote repository.',
    'timeout',
  ])('offline: %s', (text) => expect(classifyGitFailure(text)).toBe('offline'));

  it.each([' ! [rejected] main -> main (fetch first)', 'Host key verification failed.\nfatal: Could not read from remote repository.', '', null])('other: %s', (text) => expect(classifyGitFailure(text)).toBe('other'));
});
