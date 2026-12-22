import { describe, expect, it } from 'vitest';
import { claudeFit, claudeUnsupportedText, rangeCeiling, rangeMinimum, updateCommandFor } from '../../src/shared/claude-update';

const range = '>=2.1.326 <2.2.0';
const c = (version: string | null, supported = false, found = true) => ({ found, version, supported, range });

describe('range bounds', () => {
  it('reads the lower bound and the exclusive ceiling', () => {
    expect(rangeMinimum(range)).toBe('2.1.326');
    expect(rangeCeiling(range)).toBe('2.2.0');
    expect(rangeMinimum('')).toBeNull();
    expect(rangeCeiling('>=1.0.0')).toBeNull();
  });
});

describe('claudeFit', () => {
  it('tells missing, too old, too new, unreadable and ok apart', () => {
    expect(claudeFit(c(null, false, false))).toBe('missing');
    expect(claudeFit(c('2.1.248'))).toBe('tooOld');
    expect(claudeFit(c('2.2.0'))).toBe('tooNew');
    expect(claudeFit(c('2.3.1'))).toBe('tooNew');
    expect(claudeFit(c(null))).toBe('unreadable');
    expect(claudeFit(c('2.1.330', true))).toBe('ok');
  });
});

describe('claudeUnsupportedText', () => {
  it('too old: says update and the plain minimum, never the range', () => {
    const text = claudeUnsupportedText(c('2.1.248'));
    expect(text).toContain('2.1.248');
    expect(text).toContain('2.1.326 or newer');
    expect(text).toMatch(/update/i);
    expect(text).not.toContain('<2.2.0');
    expect(text).not.toContain('>=');
  });
  it('too new: the app is behind, Claude Code is not told to update', () => {
    const text = claudeUnsupportedText(c('2.3.0'));
    expect(text).toContain('Update this app');
    expect(text).not.toMatch(/update it/i);
  });
});

describe('updateCommandFor', () => {
  it('Homebrew, by the path or by the resolved path', () => {
    expect(updateCommandFor('/opt/homebrew/bin/claude').command).toBe('brew upgrade claude-code');
    expect(updateCommandFor('/usr/local/bin/claude', '/usr/local/Caskroom/claude-code/2.1.248/claude').command).toBe('brew upgrade claude-code');
    expect(updateCommandFor('/home/me/.linuxbrew/bin/claude').command).toBe('brew upgrade claude-code');
    expect(updateCommandFor('/usr/local/Cellar/claude-code/1/bin/claude').native).toBe(false);
  });
  it('WinGet, case-insensitive', () => {
    expect(updateCommandFor('C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe').command).toBe('winget upgrade Anthropic.ClaudeCode');
    expect(updateCommandFor('c:\\users\\me\\appdata\\local\\microsoft\\winget\\links\\claude.exe').command).toBe('winget upgrade Anthropic.ClaudeCode');
  });
  it('npm', () => {
    expect(updateCommandFor('/usr/local/lib/node_modules/@anthropic-ai/claude-code/bin/claude').command).toBe('npm install -g @anthropic-ai/claude-code@latest');
    expect(updateCommandFor('/home/me/.npm-global/bin/claude').command).toBe('npm install -g @anthropic-ai/claude-code@latest');
    expect(updateCommandFor('C:\\Users\\me\\AppData\\Roaming\\npm\\claude.exe').command).toBe('npm install -g @anthropic-ai/claude-code@latest');
  });
  it('the native install is `claude update`, and the only one the app runs', () => {
    expect(updateCommandFor('/Users/me/.local/bin/claude')).toEqual({ command: 'claude update', native: true, method: 'native' });
    expect(updateCommandFor('/Users/me/.local/bin/claude', '/Users/me/.local/share/claude/versions/2.1.248')).toEqual({ command: 'claude update', native: true, method: 'native' });
    expect(updateCommandFor('C:\\Users\\me\\.local\\bin\\claude.exe').native).toBe(true);
    expect(updateCommandFor(null).native).toBe(true);
  });
});

describe('updateCommandFor by install method', () => {
  it('names the method, and the Homebrew cask from the Caskroom path', () => {
    expect(updateCommandFor('/usr/local/bin/claude', '/usr/local/Caskroom/claude-code@latest/2.1.356/claude')).toEqual({ command: 'brew upgrade claude-code@latest', native: false, method: 'brew', cask: 'claude-code@latest' });
    expect(updateCommandFor('/opt/homebrew/bin/claude', '/opt/homebrew/Caskroom/claude-code/2.1.352/claude').cask).toBe('claude-code');
    expect(updateCommandFor('C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe').method).toBe('winget');
  });
  it('an npm package under the Node of Homebrew is updated with npm', () => {
    expect(updateCommandFor('/opt/homebrew/bin/claude', '/opt/homebrew/lib/node_modules/@anthropic-ai/claude-code/cli.js').method).toBe('npm');
  });
  it('npm follows the channel', () => {
    const p = '/usr/local/lib/node_modules/@anthropic-ai/claude-code/bin/claude';
    expect(updateCommandFor(p, null, 'stable').command).toBe('npm install -g @anthropic-ai/claude-code@stable');
    expect(updateCommandFor(p).command).toBe('npm install -g @anthropic-ai/claude-code@latest');
  });
});
