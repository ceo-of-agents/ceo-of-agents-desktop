import { describe, expect, it } from 'vitest';
import { terminalName } from '../src/main/system/terminal-name';

describe('terminalName', () => {
  it('says a command window on Windows and Terminal elsewhere', () => {
    expect(terminalName('win32')).toBe('a command window');
    expect(terminalName('darwin')).toBe('Terminal');
    expect(terminalName('linux')).toBe('Terminal');
  });
});
