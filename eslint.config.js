// @ts-check
import js from '@eslint/js';
import importX from 'eslint-plugin-import-x';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import prettier from 'eslint-config-prettier';

// ADR-0001 §2.4 唯一允许的依赖边（包名 → 允许依赖的内部包）
const INFRA_PACKAGES = ['media', 'storage', 'audio', 'io'];

// import-x/no-restricted-paths zones：zone { target: A, from: B } = B 不得 import A
const restrictedPathZones = [];
for (const target of INFRA_PACKAGES) {
  // core/constants 不得反向依赖基础设施包
  restrictedPathZones.push(
    {
      target: `./packages/${target}/**`,
      from: './packages/core/**',
      message: '@hrvs/core 不得依赖基础设施包（ADR-0001 §2.4 单向依赖）',
    },
    {
      target: `./packages/${target}/**`,
      from: './packages/constants/**',
      message: '@hrvs/constants 不得依赖任何其他包（ADR-0001 §2.3）',
    },
  );
  // 基础设施包之间互禁
  for (const source of INFRA_PACKAGES) {
    if (source !== target) {
      restrictedPathZones.push({
        target: `./packages/${target}/**`,
        from: `./packages/${source}/**`,
        message: '基础设施包之间禁止互相依赖（ADR-0001 §2.4 规则 1）',
      });
    }
  }
}
// 任何内部包不得依赖 apps/web
restrictedPathZones.push({
  target: './apps/web/**',
  from: './packages/**',
  message: '内部包不得反向依赖 apps/web（ADR-0001 §2.4）',
});

// ADR-0012 §5.4 / 甲SA G1 B-2 + C1 S5③：mp4-muxer 的**静态** import/
// export-from/CJS require 全仓禁止；**动态** import('mp4-muxer') 也只允许
// 出现在 apps/web/src/features/export/**（位置纪律工具化，G1 §8.2-3）。
// 导出目录由文末豁免块整体重置 no-restricted-syntax（仅保留危险 HTML/
// ObjectURL 规则），故该目录内静态/动态均允许——产物侧由 check-bundle
// 正向断言 vendor-export 必须为异步 chunk 兜底（豁免内静态 import 会使
// vendor-export 进入口闭包而使 check-bundle 失败）。
// 四段边界由 apps/web/src/features/export/eslintBoundary.test.ts 自动化。
const mp4MuxerImportRules = [
  {
    selector: "ImportDeclaration[source.value='mp4-muxer']",
    message:
      '禁止静态 import mp4-muxer：仅允许 apps/web/src/features/export/** 内动态 await import()（ADR-0012 §5.4，vendor-export 异步 chunk、初包零增长）',
  },
  {
    selector: "ExportAllDeclaration[source.value='mp4-muxer']",
    message:
      '禁止静态 re-export mp4-muxer：仅允许导出管线内动态 import()（ADR-0012 §5.4）',
  },
  {
    selector: "ExportNamedDeclaration[source.value='mp4-muxer']",
    message:
      '禁止静态 re-export mp4-muxer：仅允许导出管线内动态 import()（ADR-0012 §5.4）',
  },
  {
    selector:
      "CallExpression[callee.name='require'][arguments.length>=1][arguments.0.value='mp4-muxer']",
    message:
      '禁止 require(mp4-muxer)：仅允许导出管线内 ESM 动态 import()（ADR-0012 §5.4）',
  },
  {
    selector: "ImportExpression[source.value='mp4-muxer']",
    message:
      '禁止在 features/export 目录之外动态 import mp4-muxer：动态加载位置为导出管线评审约定（ADR-0012 §5.4/G1 S5），vendor-export 必须保持单一异步 chunk',
  },
];

// SA-03 §2.6：危险 HTML API + ObjectURL 收口，全仓 TS/TSX 生效
const dangerousSyntaxRules = [
  {
    selector: 'AssignmentExpression[left.property.name="innerHTML"]',
    message: '禁止 .innerHTML 赋值（react/no-danger 同源红线，ADR-0004）',
  },
  {
    selector:
      "CallExpression[callee.object.name='document'][callee.property.name='write']",
    message: '禁止 document.write（ADR-0004）',
  },
  {
    selector: "CallExpression[callee.property.name='insertAdjacentHTML']",
    message: '禁止 insertAdjacentHTML（ADR-0004）',
  },
  {
    selector:
      "CallExpression[callee.object.name='URL'][callee.property.name=/^(createObjectURL|revokeObjectURL)$/]",
    message:
      'ObjectURL 仅允许 packages/media/**/object-url-registry.ts 收口（ADR-0008 §6.1）',
  },
];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dist-test/**',
      '**/dist-types/**',
      '**/coverage/**',
      '**/.vite/**',
      'playwright-report/**',
      'test-results/**',
      '.fixtures-cache/**',
      '**/*.map',
      // ADR-0012 独立证据工程（自带 npm/package-lock，CI 不安装、不属 pnpm workspace），
      // 不适用产品 lint 门禁；PoC 代码保持评审时原貌（甲SA G1 评审报告 §2-⑪）。
      'scripts/spike/**',
    ],
  },

  // ── 全仓库 JS 基线 ───────────────────────────────────────────
  js.configs.recommended,
  ...tseslint.configs.recommended,

  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },

  // ── 全仓 JS/MJS：mp4-muxer 静态 import 禁令（ADR-0012 §5.4）──────
  // TS/TSX 的同规则在下方 TS 块内合并声明（flat config 同名规则后者整体
  // 覆盖，不能拆两个块）；导出管线目录由末尾豁免块重置。
  {
    files: ['**/*.{js,mjs,cjs}'],
    rules: {
      'no-restricted-syntax': ['error', ...mp4MuxerImportRules],
    },
  },

  // ── 全仓 TS/TSX：分层规则 + 危险 API + any/ts-comment 策略 ─────
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    plugins: {
      'import-x': importX,
    },
    rules: {
      'import-x/no-restricted-paths': [
        'error',
        { basePath: '.', zones: restrictedPathZones },
      ],
      'import-x/no-internal-modules': [
        'error',
        {
          forbid: ['@hrvs/*/src/**'],
        },
      ],
      'no-restricted-syntax': [
        'error',
        ...dangerousSyntaxRules,
        ...mp4MuxerImportRules,
      ],
      // any：warn 级，必须同行尾注释理由，评审逐个过（SA-03 §2.6）
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-expect-error': 'allow-with-description',
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-check': false,
          minimumDescriptionLength: 3,
        },
      ],
    },
  },

  // ── apps/web：浏览器 + React ─────────────────────────────────
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser },
    },
    settings: {
      react: { version: 'detect' },
    },
    plugins: {
      react,
      'react-hooks': reactHooks,
    },
    rules: {
      ...react.configs.flat.recommended.rules,
      ...react.configs.flat['jsx-runtime'].rules,
      ...reactHooks.configs['recommended-latest'].rules,
      'react/prop-types': 'off',
      'react/no-danger': 'error',
      'react/jsx-key': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },

  // ── e2e：浏览器环境（@playwright/test 提供 expect/test）───────
  {
    files: ['e2e/**/*.ts'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
  },

  // ── 测试文件例外：允许本包内部模块深路径（ADR-0001 §2.4 规则 5）──
  {
    files: [
      '**/*.test.{ts,tsx}',
      '**/*.spec.{ts,tsx}',
      '**/test/**',
      '**/__tests__/**',
    ],
    rules: {
      'import-x/no-internal-modules': 'off',
    },
  },

  // ── core/constants 纯净性扫描对本包测试豁免（ADR-0001 §2.6），危险 HTML 规则保留 ──
  {
    files: ['packages/**/*.test.ts', 'packages/**/*.spec.ts'],
    rules: {
      'no-restricted-globals': 'off',
      'no-restricted-syntax': [
        'error',
        ...dangerousSyntaxRules,
        ...mp4MuxerImportRules,
      ],
    },
  },

  // ── packages/core + packages/constants 叠加（SA-03 §2.6）─────
  {
    files: [
      'packages/core/src/**/*.{ts,tsx}',
      'packages/constants/src/**/*.{ts,tsx}',
    ],
    extends: [...tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error', // 红线 §8.2
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'core/constants 零 DOM（ADR-0001 §2.3）' },
        { name: 'document', message: 'core/constants 零 DOM（ADR-0001 §2.3）' },
        { name: 'localStorage', message: 'core/constants 零平台 API' },
        { name: 'indexedDB', message: 'core/constants 零平台 API' },
      ],
      'no-restricted-syntax': [
        'error',
        ...dangerousSyntaxRules,
        ...mp4MuxerImportRules,
        {
          selector:
            'Identifier[name=/^(window|document|localStorage|indexedDB)$/]:not(MemberExpression > .property)',
          message: 'core/constants 禁止浏览器全局（ADR-0001 §2.3/§2.6）',
        },
        {
          selector:
            'TSTypeReference > Identifier[name=/^(HTMLVideoElement|File|Blob|Window|Document|FileList|FileReader)$/]',
          message: 'core/constants 禁止 DOM/文件类型（ADR-0001 §2.3）',
        },
      ],
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-dom', 'react-*'],
              message: 'core/constants 禁止 React（ADR-0001 §2.3）',
            },
            {
              group: [
                '@hrvs/media',
                '@hrvs/storage',
                '@hrvs/audio',
                '@hrvs/io',
              ],
              message: 'core/constants 不得依赖基础设施包（ADR-0001 §2.4）',
            },
          ],
        },
      ],
    },
  },

  // ── ObjectURL 白名单：仅 media 注册表（文件落地后精确放行）─────
  {
    files: ['packages/media/**/object-url-registry.ts'],
    rules: {
      'no-restricted-syntax': 'off',
      'no-restricted-globals': 'off',
    },
  },

  // ── ADR-0012 §5.4：导出管线是 mp4-muxer 唯一豁免目录（静态/动态均可）──
  // 后置块整体重置 no-restricted-syntax：危险 HTML/ObjectURL 规则保留，
  // 移除全部 mp4-muxer 位置规则（含静态禁令与 C1 S5③ 动态位置禁令）；
  // check-bundle 从产物侧正向断言 vendor-export 必须作为异步 chunk 存在且
  // 不在入口闭包，防止静态 import 经此豁免污染初包或分组被删/被并包。
  {
    files: ['apps/web/src/features/export/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': ['error', ...dangerousSyntaxRules],
    },
  },

  prettier,
);
