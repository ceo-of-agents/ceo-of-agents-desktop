import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

const formatMessage = 'Format dates, times and numbers with the helpers in src/shared/format.ts (they use the interface language).';
const formatSelectors = [
  { selector: "CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/]", message: formatMessage },
  { selector: "NewExpression[callee.object.name='Intl'][callee.property.name=/^(DateTimeFormat|NumberFormat|RelativeTimeFormat|ListFormat)$/]", message: formatMessage },
];
const textMessage = 'Interface text goes through t() with a key in src/shared/strings/en.json, never inline.';
const textAttributes = 'title|placeholder|aria-label|alt|label';
const jsxTextSelectors = [
  { selector: 'JSXText[value=/[A-Za-z]/]', message: textMessage },
  { selector: `JSXAttribute[name.name=/^(${textAttributes})$/] > Literal[value=/[A-Za-z]/]`, message: textMessage },
  { selector: `JSXAttribute[name.name=/^(${textAttributes})$/] > JSXExpressionContainer > Literal[value=/[A-Za-z]/]`, message: textMessage },
  { selector: `JSXAttribute[name.name=/^(${textAttributes})$/] > JSXExpressionContainer > TemplateLiteral > TemplateElement[value.raw=/[A-Za-z]/]`, message: textMessage },
];

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'out/**', 'test/fixtures/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  // Interface language: dates, times and numbers are formatted in src/shared/format.ts (the UI locale), nowhere else.
  { files: ['src/**/*.{ts,tsx}'], rules: { 'no-restricted-syntax': ['error', ...formatSelectors] } },
  // Interface text goes through t() (src/shared/strings/en.json): no letters in JSX text or in these JSX attributes.
  { files: ['src/renderer/**/*.tsx'], rules: { 'no-restricted-syntax': ['error', ...formatSelectors, ...jsxTextSelectors] } },
  { files: ['src/shared/format.ts'], rules: { 'no-restricted-syntax': 'off' } },
  // Live-check scripts are run by hand against hq copies; keep them readable, not strict.
  { files: ['scripts/**'], rules: { 'no-console': 'off', '@typescript-eslint/no-unused-vars': 'off', 'no-empty': 'off' } },
  // The harness main process is plain CommonJS (Electron loads it directly).
  { files: ['scripts/shots/*.cjs', 'scripts/pages/*.cjs'], rules: { '@typescript-eslint/no-require-imports': 'off' } },
);
