// jsdom has no `CSS.escape`, which the design system's stream filter uses. Chromium has it. The ids here need no escaping.
if (typeof window !== 'undefined') (globalThis as { CSS?: { escape(value: string): string } }).CSS ??= { escape: (value) => value };
