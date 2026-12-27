/**
 * 时间轴 → 播放 FSM 的结构缝（DEV2-02；FR-08-3/FR-09；ADR-0003 §2.5）。
 *
 * 时间轴**不持有第二份 PlaybackState**（任务红线：与 DEV3-01 同一状态）：
 * - seek：刻度尺点击经 {@link TimelinePlaybackSeam.seekGlobal} 进入
 *   DEV3-01 PlaybackController 的同一 FSM（playbackTransition 'seek'）；
 * - tick：播放 rAF 推进 FSM 后，controller 经 kernelSink 单向镜像
 *   `kernel.setPlayhead(globalMs)`，本目录 KernelPlayhead 订阅该原始值移动。
 *
 * 结构类型与 `features/player`（DEV3-01）的 PlaybackController.seekGlobal
 * 逐字兼容；DEV5-04 组合根直接把 controller 实例作为 playback 传入，
 * timeline 不 import features/player（目录主权/依赖方向）。
 * 未注入 playback（纯内核/组件测试）时回退 kernel.setPlayhead 会话镜像。
 */
export interface TimelinePlaybackSeam {
  /** 刻度尺点击/外部 seek 入口；globalMs 为全局时间轴整数毫秒。 */
  seekGlobal(globalMs: number): void;
  /**
   * B7-6 双击定位后的开始播放入口（可选；结构与 PlaybackController.requestPlay
   * 逐字兼容——无播放源片段走 AI Toast 口径，不改变 FSM 真相归属）。
   * 未注入（纯内核/组件测试）时双击只 seek 不播放。
   */
  requestPlay?(): void;
}
