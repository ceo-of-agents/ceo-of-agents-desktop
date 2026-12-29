#!/usr/bin/env node
// A fake `claude -p` for "Find my streams" (no model call). Each call appends its arguments and prompt as one JSON line to FAKE_CLAUDE_LOG, then
// answers by FAKE_STREAMS (a JSON file): an array with one entry per call (the last one repeats). An entry is
//   {"proposals": [...]}   answered as the JSON object
//   {"raw": "<text>"}      answered as it is (a cut or unreadable answer)
//   {"slow": true}         no answer for 20 s
//   {"crash": true}        exit 3
import fs from 'node:fs';

let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (prompt += c));
process.stdin.on('end', async () => {
  const log = process.env.FAKE_CLAUDE_LOG;
  let calls = 1;
  try {
    calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length + 1;
  } catch {
    calls = 1;
  }
  fs.appendFileSync(log, `${JSON.stringify({ argv: process.argv.slice(2), prompt })}\n`);
  const answers = JSON.parse(fs.readFileSync(process.env.FAKE_STREAMS, 'utf8'));
  const a = answers[Math.min(calls, answers.length) - 1];
  if (a.crash) {
    process.stderr.write('boom\n');
    process.exit(3);
  }
  if (a.slow) await new Promise((r) => setTimeout(r, 20000));
  const result = a.raw ?? JSON.stringify({ proposals: a.proposals ?? [] });
  process.stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result })}\n`);
});
