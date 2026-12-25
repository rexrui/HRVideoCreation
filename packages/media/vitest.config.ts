import { defineConfig } from 'vitest/config';

/**
 * @hrvs/media 单测（ADR-0006 §2 表：media 与 audio/storage/io 同档，M1 不设覆盖率硬阈值）。
 * 环境取 node（零 DOM）：video 元素经 VideoElementFactory seam 注入脚本 fake，
 * ObjectURL 经 core ObjectUrlFactory seam 注入计数 fake；唯一真实 URL 收口在
 * object-url-registry.ts 的 BrowserObjectUrlFactory（Node22 亦提供 URL.createObjectURL）。
 */
export default defineConfig({
  test: {
    name: 'media',
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'html', 'json-summary'],
    },
  },
});
