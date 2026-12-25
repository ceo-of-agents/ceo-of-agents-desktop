// @vitest-environment jsdom
// A command never reaches the screen: from the stream events through the tracker to the panel, the sheet and the chart.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { DispatchTracker } from '../../src/main/org/dispatches';
import { readOrgChart } from '../../src/main/hq/org-chart';
import { DepartmentDispatches } from '../../src/renderer/DispatchIndicator';
import { DispatchFocus } from '../../src/renderer/DispatchFocus';
import { OrgChart } from '../../src/renderer/OrgChart';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('a helper that runs a command with a folder path and a token', () => {
  it('shows nothing of it in the panel, the tooltips, the sheet, the chart or the saved file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-lines-'));
    const file = path.join(dir, 'dispatches.json');
    const tr = new DispatchTracker({ file, departments: () => [{ id: 'engineering', agent: 'max', persona: 'Max' }], onChange: () => undefined, onEnded: () => undefined });
    const command = 'cd /Users/x/y && TOKEN=abc npm test';
    tr.handle({ kind: 'tool-use', id: 'a', name: 'Agent', input: { subagent_type: 'max', description: 'Fix the CI', run_in_background: true } });
    tr.handle({ kind: 'task-started', toolUseId: 'a', taskId: 'P', agent: 'max', description: 'Fix the CI', background: true });
    tr.handle({ kind: 'nested-started', taskId: 'h', parentTaskId: 'P', toolUseId: 'c', agent: 'max-worker', description: 'Run the tests', background: false });
    tr.handle({ kind: 'sub-tool-use', parentToolUseId: 'c', id: 'b', name: 'Bash', input: { command, description: command } });
    tr.handle({ kind: 'task-progress', toolUseId: 'c', taskId: 'h', description: `Running ${command}` });
    tr.handle({ kind: 'nested-activity', taskId: 'h', description: command });
    tr.handle({ kind: 'task-progress', toolUseId: 'a', taskId: 'P', description: `Running ${command}` });
    const list = tr.list();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const chart = readOrgChart(path.join(__dirname, '..', 'fixtures', 'org-chart', 'coa'), new Date());
    const noop = () => undefined;
    act(() => root.render(
      <>
        <DepartmentDispatches dispatches={list} name="Max" cosName="Ada" />
        <DispatchFocus open dispatch={list[0]} onClose={noop} />
        <OrgChart chart={chart} live={{ cos: { busy: false, handoffsWaiting: 0 }, departments: {} }} cosName="Ada" orgPath="/hq" waitingCount={0} roles={{}} tabs={[]} askFixPending={false}
          onAskFix={noop} onCos={noop} onCeo={noop} onDepartment={noop} onChat={noop} dispatches={list} />
      </>,
    ));
    const shown = document.body.innerHTML;
    expect(shown).toContain('Run the tests');
    expect(shown).toContain('Now: Running the tests');
    for (const never of ['/Users', 'TOKEN', '=abc', 'npm test']) {
      expect(shown).not.toContain(never);
      expect(fs.readFileSync(file, 'utf8')).not.toContain(never);
    }
    act(() => root.unmount());
    document.body.innerHTML = '';
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
