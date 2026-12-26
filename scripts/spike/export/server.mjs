/**
 * ADR-0012 Spike 专用静态服务器（零依赖，Node 内置）。
 *
 * 用途：
 * - 以 ES Module 方式提供 public/ 与隔离 node_modules/（mp4-muxer、@ffmpeg/*）；
 * - POST /upload?name=xxx 接收浏览器产出的媒体 Blob，落盘 out/ 供 ffprobe 取证；
 * - COEP=1 时附加 COOP/COEP 头，模拟“静态部署补齐跨域隔离头”后的环境，
 *   用于实测 SharedArrayBuffer / ffmpeg.wasm 多线程前提。
 *
 * 纪律：仅 scripts/spike 使用，不进 apps/web 主包，不被 CI 引用。
 */
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(ROOT, 'out');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

export function startServer(port = 8799, { coep = false } = {}) {
  return new Promise((resolveServer) => {
    const server = createServer(async (req, res) => {
      try {
        if (req.method === 'POST' && req.url?.startsWith('/upload?')) {
          const name = new URL(req.url, 'http://x').searchParams.get('name');
          if (!name || /[\\/]|\.\./.test(name)) {
            res.writeHead(400).end('bad name');
            return;
          }
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            chunks.push(chunk);
            size += chunk.length;
            if (size > 300 * 1024 * 1024) {
              res.writeHead(413).end('too large');
              req.destroy();
              return;
            }
          }
          await mkdir(OUT_DIR, { recursive: true });
          await writeFile(join(OUT_DIR, name), Buffer.concat(chunks));
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true, name, bytes: size }));
          console.log(`[upload] ${name} ${(size / 1024).toFixed(1)} KiB`);
          return;
        }

        const urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
        const rel = urlPath === '/' ? '/public/lab.html' : urlPath;
        const filePath = normalize(join(ROOT, rel));
        if (!filePath.startsWith(ROOT) || !existsSync(filePath)) {
          res.writeHead(404).end(`not found: ${rel}`);
          return;
        }
        const headers = { 'content-type': MIME[extname(filePath)] ?? 'application/octet-stream' };
        if (coep) {
          headers['Cross-Origin-Opener-Policy'] = 'same-origin';
          headers['Cross-Origin-Embedder-Policy'] = 'require-corp';
        }
        res.writeHead(200, headers);
        res.end(await readFile(filePath));
      } catch (error) {
        res.writeHead(500).end(String(error));
      }
    });
    server.listen(port, '127.0.0.1', () => {
      console.log(`[spike-server] http://127.0.0.1:${port}/ (COOP/COEP=${coep}) root=${ROOT}`);
      resolveServer(server);
    });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8799);
  await startServer(port, { coep: process.env.COEP === '1' });
}
