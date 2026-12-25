import { describe, expect, it } from 'vitest';
import { stepText } from '../../src/main/org/dispatch-step';

const bash = (description: unknown, command = 'gh run watch 12'): string => stepText('Bash', { command, description });

describe('what a sub-agent is doing now', () => {
  it('uses the description of a command when it is plain', () => {
    for (const said of ['Wait for the checks to finish', "Read the department's notes", "Compare the checks' results with the users' data"]) expect(bash(said)).toBe(said);
    expect(stepText('PowerShell', { command: 'dir', description: 'List the folder' })).toBe('List the folder');
  });
  it('falls back to the app words for a description with a path, a web address, quoted text, an equals sign or too long', () => {
    for (const said of [
      'Open /Users/x/y', 'Read src\\main', 'Clean ~ folder', 'Fetch https://example.org', 'Ping www.acme', 'Look up acme.com', 'Call localhost', 'Reach 10.0.0.1',
      'Run "npm test"', "Run 'npm test' now", 'Search for ‘secret’', 'Echo `id`', 'Set TOKEN=abc', 'x'.repeat(81), '', 7, undefined,
    ]) expect(bash(said)).toBe('Checking GitHub');
    expect(bash('x'.repeat(80))).toBe('x'.repeat(80));
  });
  it('never shows the command', () => {
    expect(bash(undefined, 'cd /Users/x/y && TOKEN=abc npm test')).toBe('Running the tests');
    expect(bash(undefined, 'curl -H secret example.org')).toBe('Running a command');
  });
  it('for other tools says the app words, else "Working"', () => {
    expect(stepText('Read', { file_path: '/a/b/notes.md', description: 'ignored' })).toBe('Reading notes.md');
    expect(stepText('SomethingElse', { description: 'ignored' })).toBe('Working');
  });
});
