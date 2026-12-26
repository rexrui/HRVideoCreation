/**
 * AudioContext 最小结构化面（seam 内侧类型）。
 *
 * 纪律（ADR-0006 §2.3 / 契约 §9.6/§9.7 / TSR-6）：
 * - 引擎只依赖本文件的最小接口，绝不直接引用全局 AudioContext；
 * - 生产形态由 browserAudioContextFactory 经 core 的 AudioContextFactory seam 创建，
 *   真实 AudioContext 结构满足本接口（方法签名双变）；
 * - 单测/E2E 注入 fake（记录 createOscillator/createGain/start/stop/resume）。
 */
import type { Waveform } from '@hrvs/constants';
import type { AudioContextLike } from '@hrvs/core';

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): AudioParamLike;
  linearRampToValueAtTime(value: number, endTime: number): AudioParamLike;
  /**
   * 原型 L1093 释放段使用 exponentialRampToValueAtTime(0.001, beat−10ms)；
   * 前一事件为 0.7@25ms（非 0），满足指数斜坡合法前置值。
   */
  exponentialRampToValueAtTime(value: number, endTime: number): AudioParamLike;
}

export interface AudioNodeLike {
  // 方法签名（非属性函数）以保持结构化双变，真实 AudioNode 重载可满足。
  connect(destination: AudioNodeLike): AudioNodeLike;
  disconnect(): void;
}

export interface OscillatorNodeLike extends AudioNodeLike {
  /** 引擎只写 'sine' | 'triangle'（#1/#11/#13 triangle，其余 sine）。 */
  type: Waveform;
  readonly frequency: AudioParamLike;
  start(when?: number): void;
  stop(when?: number): void;
  onended: (() => void) | null;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

/**
 * 演奏所需的 AudioContext 面：core seam 的 AudioContextLike（resume/close）
 * 加调度三件套（currentTime/destination/createOscillator/createGain）。
 */
export interface AudioGraphContext extends AudioContextLike {
  readonly currentTime: number;
  readonly destination: AudioNodeLike;
  createOscillator(): OscillatorNodeLike;
  createGain(): GainNodeLike;
}

/**
 * 图工厂：core `AudioContextFactory`（@hrvs/core 冻结 seam）的音频包内宽化版本。
 * create() 返回 null 表示当前环境无 Web Audio（ADR-0007 R-5 → Toast 降级）。
 */
export interface AudioGraphFactory {
  create(): AudioGraphContext | null;
}
