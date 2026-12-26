import { expect, test } from './qa2/qa-test';
import {
  audioLog,
  expectTriangleOnlyAt,
  installAudioSpy,
} from './qa2/audio-spy';
import { setBootstrapOverrides } from './qa2/bootstrap';
import { BOOTSTRAP_OVERRIDES_KEY } from './qa2/constants';
import { installIdbPutFault } from './qa2/idb-faults';

/**
 * QA2-01 测试基建自检（非 @p0，不拍产品；只验证 TSR-3②/6/§12.3 的测试侧包装器可用）。
 * 覆盖：AudioContext spy 序列、IDB put reject/hang 注入、bootstrap override 预注册。
 */
test.describe('QA2-01 基建自检：spy / 故障注入 / override', () => {
  test('AudioContext 记录器捕获 oscillator 类型序列与 resume 调用栈', async ({
    page,
    qa,
  }) => {
    await installAudioSpy(page);
    await qa.installRoutes();
    await qa.gotoStub();
    await page.evaluate(() => {
      const ctx = new AudioContext();
      const types = ['sine', 'sine', 'triangle'] as const;
      for (const t of types) {
        const osc = ctx.createOscillator();
        osc.type = t;
        const gain = ctx.createGain();
        gain.gain.value = 0.12;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(0);
        osc.stop(0.25);
      }
      void ctx.resume();
    });
    await expect
      .poll(async () => (await audioLog(page)).length)
      .toBeGreaterThan(0);
    const log = await audioLog(page);
    const oscTypes = log
      .filter((e) => e.type === 'osc-type')
      .map((e) => String(e.value));
    expect(oscTypes).toEqual(['sine', 'sine', 'triangle']);
    expect(log.some((e) => e.type === 'resume' && Boolean(e.stack))).toBe(true);
    expect(
      log.filter((e) => e.type === 'gain-value').map((e) => e.value),
    ).toEqual([0.12, 0.12, 0.12]);
    expectTriangleOnlyAt(['sine', 'sine', 'triangle'], [3]);
    expect(() =>
      expectTriangleOnlyAt(['sine', 'sine', 'triangle'], [1]),
    ).toThrow();
  });

  test('IDB put reject 注入交付 QuotaExceededError；hang 注入可释放', async ({
    page,
    qa,
  }) => {
    const fault = await installIdbPutFault(page, {
      mode: 'reject',
      stores: ['projects'],
    });
    await qa.installRoutes();
    await qa.gotoStub();
    const rejected = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('qa2-selftest-db', 1);
        req.onupgradeneeded = () =>
          req.result.createObjectStore('projects', { keyPath: 'id' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return new Promise<{ name: string; via: string }>((resolve, reject) => {
        const req = db
          .transaction('projects', 'readwrite')
          .objectStore('projects')
          .put({ id: 'x' });
        req.onerror = (ev) => {
          ev.preventDefault();
          resolve({ name: req.error?.name ?? 'none', via: 'onerror' });
        };
        req.onsuccess = () => reject(new Error('reject 注入未生效'));
        setTimeout(() => reject(new Error('reject 注入超时')), 2000);
      });
    });
    expect(rejected).toEqual({ name: 'QuotaExceededError', via: 'onerror' });
    expect(await fault.matchedPuts()).toBe(1);
  });

  test('IDB put hang 注入不 settle，释放后成功事件到达', async ({
    page,
    qa,
  }) => {
    const fault = await installIdbPutFault(page, {
      mode: 'hang',
      stores: ['projects'],
    });
    await qa.installRoutes();
    await qa.gotoStub();
    await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__qaHangDone = false;
      void (async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open('qa2-selftest-hang', 1);
          req.onupgradeneeded = () =>
            req.result.createObjectStore('projects', { keyPath: 'id' });
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const req = db
          .transaction('projects', 'readwrite')
          .objectStore('projects')
          .put({ id: 'h' });
        req.onsuccess = () => {
          w.__qaHangDone = true;
        };
      })();
    });
    const doneBefore = await page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const w = window as unknown as Record<string, unknown>;
          let frames = 0;
          const tick = (): void => {
            frames += 1;
            if (w.__qaHangDone === true || frames > 20)
              resolve(w.__qaHangDone === true);
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }),
    );
    expect(doneBefore, 'hang 释放前不得 settle').toBe(false);
    await fault.releasePutFaults();
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            (window as unknown as Record<string, unknown>).__qaHangDone ===
            true,
        ),
      )
      .toBe(true);
  });

  test('bootstrap override 预注册白名单键可在页面读到', async ({
    page,
    qa,
  }) => {
    await setBootstrapOverrides(page, { probeDriver: 'slow' });
    await qa.installRoutes();
    await qa.gotoStub();
    const v = await page.evaluate(
      (key) => (window as unknown as Record<string, unknown>)[key],
      BOOTSTRAP_OVERRIDES_KEY,
    );
    expect(v).toEqual({ probeDriver: 'slow' });
  });
});
