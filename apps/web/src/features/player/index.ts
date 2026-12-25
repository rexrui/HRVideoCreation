/**
 * features/player 公共出口（DEV3-01）。
 * DEV5-04 组合根只从本 barrel 引入播放器组件/适配工厂/seam，不深引内部文件。
 *
 * PR-A（本提交）：F-1 播放适配内核 —— 纯换算 + PlaybackController（FSM 单源、
 * 唯一 video 生命周期、rAF、kernel 派生镜像）。
 * PR-B：Player/PlayerStage/PlayerTransport React 组件与 usePlayerPlayback。
 */
export {
  PlaybackController,
  selectPlayerNavBounds,
} from './PlaybackController';
export type {
  PlaybackControllerOptions,
  PlaybackSnapshot,
  PlayerNavBounds,
  PlayerPlayState,
} from './PlaybackController';

export {
  MS_PER_SECOND,
  SOURCE_RATIO_FALLBACK,
  formatTimecode,
  localMsToSourceSeconds,
  resolveAspectRatio,
  sourceSecondsToLocalMs,
} from './playerTime';

export type {
  PlaybackKernelSink,
  PlaybackVideoElement,
  PlaybackVideoFactory,
  PlayerSourceResolver,
  PlayerVideoEventType,
  RafDriver,
} from './playerSeams';
