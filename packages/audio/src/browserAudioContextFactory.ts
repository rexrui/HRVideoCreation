/**
 * 浏览器 AudioContext 工厂 —— 全包唯一直接引用全局 AudioContext 的收口处
 * （ADR-0006 §2.3 / 契约 §9.7 AudioContextFactory seam；TSR-6：E2E 在此包装点注入）。
 *
 * 合成引擎与计划层不直接引用本文件，只依赖 AudioGraphFactory 接口；
 * apps/web/bootstrap.ts 装配时以此满足 core 冻结 seam AudioContextFactory。
 */
import type { AudioContextFactory } from '@hrvs/core';
import type { AudioGraphContext, AudioGraphFactory } from './audioGraph';

export class BrowserAudioContextFactory
  implements AudioGraphFactory, AudioContextFactory
{
  /**
   * @returns AudioContext 实例；环境不存在或构造抛错时返回 null
   *          （ADR-0007 R-5 → 上层 Toast「当前浏览器无法播放合成音乐」）。
   */
  create(): AudioGraphContext | null {
    const Ctor = globalThis.AudioContext;
    if (typeof Ctor !== 'function') {
      return null;
    }
    try {
      // 真实 AudioContext 结构满足 AudioGraphContext（connect 为重载方法，经 unknown 收窄）。
      return new Ctor() as unknown as AudioGraphContext;
    } catch {
      return null;
    }
  }
}
