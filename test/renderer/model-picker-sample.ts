// What Claude Code reports, in the shape and order it reports it (used by the picker tests and the shots).
import type { ReportedModel } from '../../src/shared/model-list';

export const SAMPLE_MODELS: ReportedModel[] = (() => {
  const all = ['low', 'medium', 'high', 'xhigh', 'max'];
  const effort = { supportsEffort: true, supportedEffortLevels: all };
  return [
    { value: 'default', displayName: 'Default (recommended)', description: 'Opus 5.6', resolvedModel: 'claude-opus-5-6', ...effort },
    { value: 'opus', displayName: 'Opus 5.6', description: 'For complex work and everyday tasks', resolvedModel: 'claude-opus-5-6', ...effort },
    { value: 'fable', displayName: 'Fable 5.2', description: 'For your toughest challenges', resolvedModel: 'claude-fable-5-2', ...effort },
    { value: 'sonnet', displayName: 'Sonnet 5.6', description: 'Most efficient for simpler tasks', resolvedModel: 'claude-sonnet-5-6', ...effort },
    { value: 'haiku', displayName: 'Haiku 5.5', description: 'Fastest for quick answers', resolvedModel: 'claude-haiku-5-5', ...effort },
    { value: 'claude-opus-5-5', displayName: 'Opus 5.5', resolvedModel: 'claude-opus-5-5', overflow: true, ...effort },
    { value: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5', resolvedModel: 'claude-sonnet-5-5', overflow: true, ...effort },
    { value: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5', resolvedModel: 'claude-haiku-4-5-20251001', overflow: true },
    { value: 'claude-opus-4-6', displayName: 'Opus 4.6', resolvedModel: 'claude-opus-4-6', overflow: true, supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'max'] },
  ];
})();
