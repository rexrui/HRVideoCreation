import { defineConfig } from 'vitest/config';

/**
 * @hrvs/storage 单测（ADR-0006 §2：与 media/audio 同档，M1 不设覆盖率硬阈值）。
 * 环境 node：IndexedDB 经 fake-indexeddb 的 IDBFactory 按用例注入（每测独立库），
 * 不依赖全局 pollution；Blob/DOMException 由 Node 22 全局提供。
 */
export default defineConfig({
  test: {
    name: 'storage',
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'html', 'json-summary'],
    },
  },
});
