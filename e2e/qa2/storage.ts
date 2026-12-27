/**
 * localStorage 断言工具（契约 §11.1/§1.4：仅允许 hrvs.* 小偏好；
 * 工程/媒体键严禁进入，TC-PER-003 直接断言）。
 */
import type { Page } from '@playwright/test';

import { LS_PREFIX } from './constants';

/** 读全部 localStorage（返回普通对象）。 */
export async function lsDump(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const out: Record<string, string> = {};
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k !== null) out[k] = window.localStorage.getItem(k) ?? '';
    }
    return out;
  });
}

export async function lsSeed(
  page: Page,
  key: string,
  value: string,
): Promise<void> {
  await page.evaluate(
    ({ key, value }) => window.localStorage.setItem(key, value),
    { key, value },
  );
}

export async function lsSeedHrvsPref(
  page: Page,
  key: string,
  value: unknown,
): Promise<void> {
  const full = key.startsWith(LS_PREFIX) ? key : `${LS_PREFIX}${key}`;
  await lsSeed(
    page,
    full,
    typeof value === 'string' ? value : JSON.stringify(value),
  );
}

export async function lsClear(page: Page): Promise<void> {
  await page.evaluate(() => window.localStorage.clear());
}

/**
 * TC-PER-003：枚举 localStorage，不允许任何工程/媒体数据键。
 * 判定：仅允许 hrvs.* 偏好键；出现 project/clip/media/blob/snapshot/__current__ 等即失败。
 */
export async function assertNoProjectDataInLs(page: Page): Promise<void> {
  const dump = await lsDump(page);
  const forbidden = Object.keys(dump).filter((k) => {
    if (k.startsWith(LS_PREFIX)) {
      return /project|clip|media|blob|snapshot|__current__/i.test(k);
    }
    return true;
  });
  if (forbidden.length > 0) {
    throw new Error(
      `localStorage 出现非 hrvs.* 偏好键或工程/媒体键：${forbidden.join(', ')}`,
    );
  }
}
