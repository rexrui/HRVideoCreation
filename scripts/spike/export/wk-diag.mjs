import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { webkit } = require('/Users/RexHua/node_modules/playwright-core');
const { startServer } = await import('./server.mjs');
const srv = await startServer(8811);
const browser = await webkit.launch();
const page = await browser.newPage();
const errors = [];
page.on('console', m => errors.push(m.type()+': '+m.text()));
await page.setContent(`<!doctype html><video id="v" controls></video>`);
const result = await page.evaluate(async (urls) => {
  const out = {};
  for (const u of urls) {
    const v = document.getElementById('v');
    v.removeAttribute('src'); v.load();
    const r = await new Promise((resolve) => {
      v.onloadedmetadata = () => resolve({ ok:true, w:v.videoWidth, h:v.videoHeight, d:v.duration });
      v.onerror = () => resolve({ ok:false, code:v.error?.code, message:v.error?.message });
      v.src = u;
    });
    out[u] = r;
  }
  return out;
}, ['/public/assets/demo-a-8s-aac.mp4','/out/route-c-webcodecs-mp4.mp4','/out/route-a-rec-mp4.mp4']);
console.log(JSON.stringify(result, null, 2));
console.log('--- console ---\n' + errors.join('\n'));
await browser.close(); srv.close(); process.exit(0);
