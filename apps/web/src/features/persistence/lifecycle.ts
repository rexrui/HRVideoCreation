/**
 * 页面生命周期 → 立即 flush 自动保存（契约 §11.3：pagehide /
 * visibilitychange=hidden 立即 flush 信封；IDB 事务在隐藏阶段可执行）。
 * 不负责 abort 探测（探测令牌归 media/bootstrap，DEV5-04 接线）。
 */
import type { AutosaveController } from './autosave';

export interface PageLifecycleTarget {
  addEventListener(
    type: 'pagehide' | 'visibilitychange',
    listener: () => void,
  ): void;
  removeEventListener(
    type: 'pagehide' | 'visibilitychange',
    listener: () => void,
  ): void;
  readonly visibilityState?: string;
}

function getDefaultTarget(): PageLifecycleTarget | null {
  const g = globalThis as { document?: PageLifecycleTarget };
  return g.document ?? null;
}

/**
 * 挂载 pagehide + visibilitychange 监听；返回卸载函数（幂等）。
 * target 可注入（单测脚本对象）；无 document 环境返回 no-op。
 */
export function attachAutosaveLifecycle(
  controller: Pick<AutosaveController, 'flush'>,
  target?: PageLifecycleTarget | null,
): () => void {
  const resolved = target === undefined ? getDefaultTarget() : target;
  if (!resolved) return () => undefined;

  const onPageHide = (): void => {
    void controller.flush();
  };
  const onVisibility = (): void => {
    if (resolved.visibilityState === 'hidden') {
      void controller.flush();
    }
  };

  resolved.addEventListener('pagehide', onPageHide);
  resolved.addEventListener('visibilitychange', onVisibility);

  return () => {
    resolved.removeEventListener('pagehide', onPageHide);
    resolved.removeEventListener('visibilitychange', onVisibility);
  };
}
