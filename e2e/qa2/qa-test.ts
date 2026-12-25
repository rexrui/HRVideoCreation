/**
 * QA2 测试基座：在 @playwright/test 之上挂测试侧基建（不碰产品代码）：
 * - console error / pageerror 收集（生产构建白名单外 console error 即红，NFR 红线）；
 * - 同源 fixture 路由与桩页；
 * - IDB/localStorage 助手按当前 page 绑定；
 * - 统一禁 sleep 口径，等待一律走显式条件。
 */
import { test as base, expect } from '@playwright/test';

import {
  idbClear,
  idbCount,
  idbGetAll,
  idbSeedAsset,
  idbSeedProject,
} from './idb';
import { gotoStubPage, installQa2Routes } from './routes';
import { assertNoProjectDataInLs, lsClear, lsDump } from './storage';

export interface ConsoleIssue {
  kind: 'console-error' | 'pageerror';
  text: string;
  url?: string;
}

export interface QaHelpers {
  installRoutes: () => Promise<void>;
  gotoStub: () => Promise<void>;
  idb: {
    clear: () => Promise<void>;
    count: (store: 'projects' | 'assets') => Promise<number>;
    getAll: <T = unknown>(store: 'projects' | 'assets') => Promise<T[]>;
    seedProject: (
      envelope: Record<string, unknown>,
      key?: string,
    ) => Promise<void>;
    seedAsset: (
      record: Record<string, unknown>,
      blob?: { bytes?: Uint8Array; type?: string },
    ) => Promise<void>;
  };
  ls: {
    clear: () => Promise<void>;
    dump: () => Promise<Record<string, string>>;
    assertNoProjectData: () => Promise<void>;
  };
  consoleIssues: ConsoleIssue[];
  expectNoConsoleErrors: () => void;
}

export const test = base.extend<{ qa: QaHelpers }>({
  qa: async ({ page, baseURL }, use) => {
    const issues: ConsoleIssue[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        issues.push({
          kind: 'console-error',
          text: msg.text(),
          url: page.url(),
        });
      }
    });
    page.on('pageerror', (err: Error) => {
      issues.push({ kind: 'pageerror', text: String(err), url: page.url() });
    });

    const helpers: QaHelpers = {
      installRoutes: () => installQa2Routes(page),
      gotoStub: () => gotoStubPage(page, baseURL ?? 'http://localhost:4173'),
      idb: {
        clear: () => idbClear(page),
        count: (store) => idbCount(page, store),
        getAll: (store) => idbGetAll(page, store),
        seedProject: (envelope, key) => idbSeedProject(page, envelope, key),
        seedAsset: (record, blob) => idbSeedAsset(page, record, blob),
      },
      ls: {
        clear: () => lsClear(page),
        dump: () => lsDump(page),
        assertNoProjectData: () => assertNoProjectDataInLs(page),
      },
      consoleIssues: issues,
      expectNoConsoleErrors: () => {
        if (issues.length > 0) {
          throw new Error(
            `页面出现 ${issues.length} 条未白名单 console error：\n${issues
              .map((i: ConsoleIssue) => `- [${i.kind}] ${i.text}`)
              .join('\n')}`,
          );
        }
      },
    };
    await use(helpers);
  },
});

export { expect };
