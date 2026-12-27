import { defineConfig } from 'vitest/config';

/**
 * @hrvs/audio 单测（ADR-0006 §2 表：audio 调度属「基础设施单测」，Node + happy-dom）。
 * AudioContext 不直连：全部经 AudioGraphFactory seam 注入 fake；
 * M0/M1 不设覆盖率硬阈值（ADR-0006 §2.1，与 media/storage/io 同档）。
 */
export default defineConfig({
  test: {
    name: 'audio',
    environment: 'happy-dom',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'html', 'json-summary'],
    },
  },
});
