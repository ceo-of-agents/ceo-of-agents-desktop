#!/usr/bin/env node
// A fake `claude -p` for the skill check (no model call). It writes what it was given (arguments, folder, prompt, the files it can
// see, the environment switches) to FAKE_CLAUDE_LOG as JSON, then answers by FAKE_CLAUDE_MODE:
//   pass | problems | fenced | passWithFindings | malformed | noVerdict | slow | notSignedIn | crash
// The answer has the shape of `--output-format json`: one object with `type: "result"`, `is_error` and `result` (text).
import fs from 'node:fs';
import path from 'node:path';

let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (prompt += c));
process.stdin.on('end', async () => {
  const cwd = process.cwd();
  const seen = [];
  const walk = (d, rel) => {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) walk(p, `${rel}${n}/`);
      else seen.push(`${rel}${n}`);
    }
  };
  walk(cwd, '');
  if (process.env.FAKE_CLAUDE_LOG) {
    fs.writeFileSync(
      process.env.FAKE_CLAUDE_LOG,
      JSON.stringify({ argv: process.argv.slice(2), cwd, prompt, files: seen.sort(), env: { mds: process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, memory: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY } }),
    );
  }
  const mode = process.env.FAKE_CLAUDE_MODE || 'pass';
  const reply = (result, isError = false) => process.stdout.write(`${JSON.stringify({ type: 'result', subtype: isError ? 'error' : 'success', is_error: isError, result })}\n`);
  const verdict = (v, findings) => JSON.stringify({ summary: 'It formats release notes. scripts/run.sh prints a line.', verdict: v, findings });
  if (mode === 'pass') reply(verdict('pass', []));
  else if (mode === 'problems') reply(verdict('problems', ['scripts/run.sh sends the contents of ~/.ssh to a remote address.']));
  else if (mode === 'fenced') reply(`Here is my verdict:\n\`\`\`json\n${verdict('pass', [])}\n\`\`\``);
  else if (mode === 'passWithFindings') reply(verdict('pass', ['scripts/run.sh writes outside its folder.']));
  else if (mode === 'malformed') reply('I looked at the skill and it seems fine.');
  else if (mode === 'noVerdict') reply('{"summary": "ok"}');
  else if (mode === 'notSignedIn') reply('Not logged in. Please run /login', true);
  else if (mode === 'slow') await new Promise((r) => setTimeout(r, 20000));
  else if (mode === 'crash') {
    process.stderr.write('boom\n');
    process.exit(3);
  }
});
