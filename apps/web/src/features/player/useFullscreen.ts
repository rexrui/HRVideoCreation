/**
 * Fullscreen API 适配（DEV3-01；FR-05-3/PLY-12）。
 * 对画面舞台容器请求全屏；API 不可用或被拒绝时**静默降级**（无错误弹窗，
 * TC-PLY-004 组件测试 stub requestFullscreen reject 验证不抛错）。
 * 监听 fullscreenchange 同步 data-fullscreen 锚点（PLY-02 §1.4）。
 */
import { useCallback, useEffect, useState } from 'react';
import type { RefObject } from 'react';

export interface FullscreenApi {
  readonly isFullscreen: boolean;
  readonly toggleFullscreen: () => void;
}

export function useFullscreen(
  stageRef: RefObject<HTMLDivElement | null>,
): FullscreenApi {
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onChange = (): void => {
      setIsFullscreen(document.fullscreenElement === stageRef.current);
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [stageRef]);

  const toggleFullscreen = useCallback((): void => {
    const stage = stageRef.current;
    if (stage === null) return;
    if (document.fullscreenElement !== null) {
      Promise.resolve(document.exitFullscreen()).catch(() => {
        // 退出被拒：静默，fullscreenchange 会收敛真实状态。
      });
      return;
    }
    try {
      const result = stage.requestFullscreen();
      if (result && typeof result.catch === 'function') {
        result.catch(() => {
          // 用户拒绝/环境不支持：静默降级（FR-05-3）。
        });
      }
    } catch {
      // 旧浏览器/非用户手势等同步异常：同样静默。
    }
  }, [stageRef]);

  return { isFullscreen, toggleFullscreen };
}
