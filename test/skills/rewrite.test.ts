import { describe, expect, it } from 'vitest';
import { rewriteBytes, rewritePluginFiles, rewritePluginText, rewrittenFingerprint, usesPluginFiles } from '../../src/main/skills/plugin-rewrite';

const FILES = ['SKILL.md', 'scripts/run.sh', 'references/guide.md', 'assets/logo.png'];
const rw = (text: string, rel = 'SKILL.md', name = 'delta') => rewritePluginText(text, rel, name, FILES);

describe('plugin path rewrite on copy', () => {
  it('${CLAUDE_PLUGIN_ROOT}/skills/<name>/ becomes ${CLAUDE_SKILL_DIR}/ in every text file', () => {
    expect(rw('Run `bash ${CLAUDE_PLUGIN_ROOT}/skills/delta/scripts/run.sh` now').text).toBe('Run `bash ${CLAUDE_SKILL_DIR}/scripts/run.sh` now');
    expect(rw('x ${CLAUDE_PLUGIN_ROOT}/skills/delta/a ${CLAUDE_PLUGIN_ROOT}/skills/delta/b', 'scripts/run.sh').text).toBe('x ${CLAUDE_SKILL_DIR}/a ${CLAUDE_SKILL_DIR}/b');
    expect(rw('${CLAUDE_PLUGIN_ROOT}/skills/delta').text).toBe('${CLAUDE_SKILL_DIR}');
  });
  it('does not touch another skill of the plugin or a longer name', () => {
    const r = rw('${CLAUDE_PLUGIN_ROOT}/skills/delta-two/x and ${CLAUDE_PLUGIN_ROOT}/skills/other/y');
    expect(r.text).toBe('${CLAUDE_PLUGIN_ROOT}/skills/delta-two/x and ${CLAUDE_PLUGIN_ROOT}/skills/other/y');
    expect(r.needsPluginFiles).toBe(true);
  });
  it('a bare relative path to a skill file inside a code span becomes ${CLAUDE_SKILL_DIR}/<path>', () => {
    expect(rw('Use `bash scripts/run.sh` and read `references/guide.md`.').text).toBe('Use `bash ${CLAUDE_SKILL_DIR}/scripts/run.sh` and read `${CLAUDE_SKILL_DIR}/references/guide.md`.');
    expect(rw('Use ``./scripts/run.sh``').text).toBe('Use ``${CLAUDE_SKILL_DIR}/scripts/run.sh``');
  });
  it('inside fenced code blocks (backticks and tildes) too, never outside them', () => {
    const src = 'Steps:\n\n```bash\nbash scripts/run.sh --fast\ncat references/guide.md\n```\n\nPlain text mentions scripts/run.sh here.\n\n~~~\nscripts/run.sh\n~~~\n';
    expect(rw(src).text).toBe('Steps:\n\n```bash\nbash ${CLAUDE_SKILL_DIR}/scripts/run.sh --fast\ncat ${CLAUDE_SKILL_DIR}/references/guide.md\n```\n\nPlain text mentions scripts/run.sh here.\n\n~~~\n${CLAUDE_SKILL_DIR}/scripts/run.sh\n~~~\n');
  });
  it('only files that exist in the skill folder; not paths that already have a prefix or a longer name', () => {
    expect(rw('`bash scripts/missing.sh`').text).toBe('`bash scripts/missing.sh`');
    expect(rw('`${CLAUDE_SKILL_DIR}/scripts/run.sh`').text).toBe('`${CLAUDE_SKILL_DIR}/scripts/run.sh`');
    expect(rw('`other/scripts/run.sh`').text).toBe('`other/scripts/run.sh`');
    expect(rw('`scripts/run.sh.bak` and `scripts/run.shx`').text).toBe('`scripts/run.sh.bak` and `scripts/run.shx`');
    expect(rw('`SKILL.md`').text).toBe('`SKILL.md`');
  });
  it('relative paths are rewritten in Markdown files only', () => {
    expect(rw('```\nbash scripts/run.sh\n```', 'scripts/run.sh').text).toBe('```\nbash scripts/run.sh\n```');
    expect(rw('```\nbash scripts/run.sh\n```', 'references/guide.md').text).toContain('${CLAUDE_SKILL_DIR}/scripts/run.sh');
  });
  it('flags needsPluginFiles for ${CLAUDE_PLUGIN_ROOT} outside the skill and ${CLAUDE_PLUGIN_DATA}', () => {
    expect(rw('see ${CLAUDE_PLUGIN_ROOT}/gates/permissions.md').needsPluginFiles).toBe(true);
    expect(rw('state in ${CLAUDE_PLUGIN_DATA}/cache').needsPluginFiles).toBe(true);
    expect(rw('only ${CLAUDE_PLUGIN_ROOT}/skills/delta/a').needsPluginFiles).toBe(false);
    expect(rw('nothing here').needsPluginFiles).toBe(false);
    expect(usesPluginFiles('x ${CLAUDE_PLUGIN_ROOT}/y')).toBe(true);
    expect(usesPluginFiles('x ${CLAUDE_SKILL_DIR}/y')).toBe(false);
  });
  it('leaves binary files and text that is not valid UTF-8 alone', () => {
    const bin = Buffer.from([0x89, 0x50, 0, 0x4e, 0x47]);
    expect(rewriteBytes('assets/logo.png', bin, 'delta', FILES).bytes).toBe(bin);
    const latin = Buffer.concat([Buffer.from('${CLAUDE_PLUGIN_ROOT}/skills/delta/a '), Buffer.from([0xe9])]);
    expect(rewriteBytes('references/guide.md', latin, 'delta', FILES).bytes).toBe(latin);
  });
  it('the same rewrite on the base and the original makes a rewritten copy equal to it', () => {
    const original = [
      { path: 'SKILL.md', bytes: Buffer.from('Run `${CLAUDE_PLUGIN_ROOT}/skills/delta/scripts/run.sh`\n') },
      { path: 'scripts/run.sh', bytes: Buffer.from('echo hi\n') },
    ];
    const copy = rewritePluginFiles(original, 'delta').files;
    expect(rewrittenFingerprint(original, 'delta')).toBe(rewrittenFingerprint(copy, 'delta'));
    expect(copy[0].bytes.toString()).toBe('Run `${CLAUDE_SKILL_DIR}/scripts/run.sh`\n');
  });
});
