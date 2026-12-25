import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// ADR-0010 §3：manualChunks 固定 vendor 分组，保证 check-bundle 统计稳定。
function manualChunks(id: string): string | undefined {
  if (!id.includes('node_modules')) {
    return undefined;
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
      output: {
        manualChunks,
      },
    },
  },
});
