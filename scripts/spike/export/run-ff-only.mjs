/** ffmpeg.wasm 路线快速复验（不写 evidence.json）。 */
import { createRequire } from 'node:module';
import { startServer } from './server.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('/Users/RexHua/Documents/DevelopingProject/AI/Orca/VedioCreation/HRVideoCreation/node_modules/.pnpm/playwright-core@1.66.1/node_modules/playwright-core');

const srv = await startServer(8821);
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('[page-error-console]', m.text().slice(0, 300)); });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
await page.goto('http://127.0.0.1:8821/public/lab.html?autorun=ffmpeg', { waitUntil: 'load' });
await page.waitForFunction(() => window.__spike?.done === true, { timeout: 420_000 });
const result = await page.evaluate(() => window.__spike);
console.log(JSON.stringify(result.metrics ?? result.error, null, 2));
await browser.close();
srv.close();
process.exit(result.error ? 1 : 0);
