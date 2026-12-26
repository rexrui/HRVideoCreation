/**
 * bootstrap override 预注册（契约 §12.3 白名单 5 名，TSR-1 补 slow 语义）。
 * 必须在应用脚本前经 addInitScript 写入；bootstrap 启动时只消费一次：
 * normal/infinity/error/slow/never 字符串名，不接受载荷/函数。
 * 未配置 → 真实实现（生产冒烟断言真实路径生效，ADR-0006 §2.3）。
 */
import type { BrowserContext, Page } from '@playwright/test';

import { BOOTSTRAP_OVERRIDES_KEY } from './constants';

export type ProbeDriverOverride =
  'normal' | 'infinity' | 'error' | 'slow' | 'never';

type InitTarget = Page | BrowserContext;

/**
 * 在下次导航/新文档生效（addInitScript）。页面已加载时需再 goto/reload。
 * 同一轮可叠加多个 key（当前契约仅 probeDriver 一个白名单键）。
 */
export async function setBootstrapOverrides(
  target: InitTarget,
  overrides: { probeDriver?: ProbeDriverOverride },
): Promise<void> {
  await target.addInitScript(
    ({ key, overrides }) => {
      const w = window as unknown as Record<string, unknown>;
      // bootstrap 只消费一次；测试侧用 defineProperty 防止产品代码改写。
      w[key] = { ...overrides };
    },
    { key: BOOTSTRAP_OVERRIDES_KEY, overrides },
  );
}

export async function clearBootstrapOverrides(
  target: InitTarget,
): Promise<void> {
  await target.addInitScript((key) => {
    const w = window as unknown as Record<string, unknown>;
    delete w[key];
  }, BOOTSTRAP_OVERRIDES_KEY);
}
