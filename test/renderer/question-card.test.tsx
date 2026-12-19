// @vitest-environment jsdom
// The question card of an AskUserQuestion call, driven in a DOM: the package card, the answers the app sends.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuestionCard } from '../../src/renderer/QuestionCard';
import { t } from '../../src/shared/strings';
import type { PermissionRequest } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const answerQuestion = vi.fn(async (_id: string, _a: Record<string, string>) => true);
const respondPermission = vi.fn(async () => undefined);

const input = {
  questions: [
    { question: 'Which database?', header: 'Database', multiSelect: false, options: [{ label: 'SQLite (Recommended)', description: 'Local file' }, { label: 'Postgres', description: 'Server' }] },
    { question: 'Which checks?', header: 'Checks', multiSelect: true, options: [{ label: 'Lint', description: '' }, { label: 'Tests', description: '' }, { label: 'Types', description: '' }] },
  ],
};
const request = { requestId: 'r1', threadKey: 'o|cos', orgId: 'o', threadId: 'cos', toolName: 'AskUserQuestion', input, summary: 'Which database? (+1 more)', rule: '' } as PermissionRequest;

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  answerQuestion.mockClear();
  respondPermission.mockClear();
  (window as unknown as { coa: unknown }).coa = { answerQuestion, respondPermission };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<QuestionCard request={request} />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const option = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('button[role="radio"], button[role="checkbox"]')).find((b) => b.textContent?.includes(label))!;
const click = (el: Element) => act(async () => void (el as HTMLElement).click());
const buttons = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.ds-question-card__footer button'));
const send = () => buttons()[0];
const type = (idx: number, value: string) =>
  act(async () => {
    const input = host.querySelectorAll<HTMLInputElement>('input[type="text"]')[idx];
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('QuestionCard', () => {
  it('renders the header chips, the questions, the options and the Recommended marker', () => {
    const html = host.innerHTML;
    expect(html).toContain('ds-question-card');
    for (const s of ['Database', 'Which database?', 'Local file', 'Postgres', 'Which checks?', t('question.pickOne'), t('question.pickMany'), t('question.send'), t('question.skip')]) expect(html).toContain(s);
    expect(html).toContain(t('question.recommended'));
    expect(host.textContent).not.toContain('(Recommended)');
    expect(html).toContain('role="radio"');
    expect(html).toContain('role="checkbox"');
  });

  it('keeps Send disabled until every question is answered', async () => {
    expect(send().disabled).toBe(true);
    await click(option('Postgres'));
    expect(send().disabled).toBe(true);
    await click(option('Lint'));
    expect(send().disabled).toBe(false);
  });

  it('single choice plus multi-select: Send answers with the labels as sent', async () => {
    await click(option('SQLite'));
    await click(option('Types'));
    await click(option('Lint'));
    await click(send());
    await flush();
    expect(answerQuestion).toHaveBeenCalledWith('r1', { 'Which database?': 'SQLite (Recommended)', 'Which checks?': 'Lint, Types' });
  });

  it('picking another single option replaces the first; unticking a multi option removes it', async () => {
    await click(option('SQLite'));
    await click(option('Postgres'));
    await click(option('Lint'));
    await click(option('Tests'));
    await click(option('Lint'));
    await click(send());
    expect(answerQuestion).toHaveBeenCalledWith('r1', { 'Which database?': 'Postgres', 'Which checks?': 'Tests' });
  });

  it('Other text replaces a single choice and is added to a multi-select', async () => {
    await click(option('Postgres'));
    await type(0, 'DuckDB');
    await click(option('Tests'));
    await type(1, 'e2e');
    await click(send());
    expect(answerQuestion).toHaveBeenCalledWith('r1', { 'Which database?': 'DuckDB', 'Which checks?': 'Tests, e2e' });
  });

  it('Skip denies the request and sends no answer', async () => {
    await click(buttons()[1]);
    expect(respondPermission).toHaveBeenCalledWith('r1', 'deny');
    expect(answerQuestion).not.toHaveBeenCalled();
  });

  it('when the answers are refused (answerQuestion returns false) the card stays and Send can be tried again', async () => {
    let settle: (ok: boolean) => void = () => undefined;
    answerQuestion.mockImplementationOnce(() => new Promise<boolean>((r) => (settle = r)));
    await click(option('SQLite'));
    await click(option('Lint'));
    await click(send());
    expect(send().disabled).toBe(true);
    await act(async () => settle(false));
    expect(send().disabled).toBe(false);
    await click(send());
    await flush();
    expect(answerQuestion).toHaveBeenCalledTimes(2);
  });

  it('when the call fails the card also lets the user try again', async () => {
    answerQuestion.mockRejectedValueOnce(new Error('ipc'));
    await click(option('SQLite'));
    await click(option('Lint'));
    await click(send());
    await flush();
    expect(send().disabled).toBe(false);
  });
});
