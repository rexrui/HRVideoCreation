import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// ADR-0010 §3：manualChunks 固定 vendor 分组，保证 check-bundle 统计稳定。
// ADR-0012 §5.4：mp4-muxer 固定独立分组 vendor-export——该库只允许在
// apps/web/src/features/export/** 内被动态 import()，故产物恒为异步 chunk，
// 不进入口闭包；check-bundle.mjs 对该分组有"不在入口闭包"硬断言。
function manualChunks(id: string): string | undefined {
  if (!id.includes('node_modules')) {
    return undefined;
  }
  if (id.includes('mp4-muxer')) {
    return 'vendor-export';
  }
  if (id.includes('@dnd-kit')) {
    return 'vendor-dnd';
  }
  if (
    id.includes('/react/') ||
    id.includes('/react-dom/') ||
    id.includes('/scheduler/')
  ) {
    return 'vendor-react';
  }
  if (id.includes('/idb/') || id.includes('/clsx/')) {
    return 'vendor-misc';
  }
  return undefined;
}

export default defineConfig({
  plugins: [react()],
  build: {
    manifest: true,
    sourcemap: false,
    rollupOptions: {
      // C1：export-harness.html 是 R1/R9 真实编码/ffprobe 证据的手跑/自动化
      // 入口（scripts/export-verify）；与 index.html 同为 MPA 入口。
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        exportHarness: fileURLToPath(
          new URL('./export-harness.html', import.meta.url),
        ),
      },
      output: {
        manualChunks,
      },
    },
  },
});
