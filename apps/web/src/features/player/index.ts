/**
 * features/player 公共出口（DEV3-01）。
 * DEV5-04 组合根只从本 barrel 引入播放器组件/适配工厂/seam，不深引内部文件。
 *
 * - PR-A：F-1 播放适配内核（playerTime 换算 + PlaybackController）。
 * - PR-B：Player/PlayerStage/PlayerTransport React 组件、usePlayerPlayback
 *   细粒度订阅、useFullscreen。
 */
export { Player, AI_CLIP_UNAVAILABLE_TOAST } from './Player';
export type { PlayerProps } from './Player';

export { PlayerStage } from './PlayerStage';
export type { PlayerStageProps } from './PlayerStage';

export { PlayerTransport } from './PlayerTransport';
export type { PlayerTransportProps } from './PlayerTransport';

export { usePlayerPlayback, usePlayerSelector } from './usePlayerPlayback';
export type {
  UsePlayerPlaybackOptions,
  PlayerPlaybackApi,
} from './usePlayerPlayback';

export { useFullscreen } from './useFullscreen';
export type { FullscreenApi } from './useFullscreen';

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

export {
  TimelineAudioDriver,
  BrowserTimelineAudioFactory,
  TIMELINE_AUDIO_UNAVAILABLE_TOAST,
} from './timelineAudioDriver';
export type {
  TimelineAudioDriverOptions,
  TimelineAudioDebugState,
  TimelineAudioGraphContext,
  TimelineAudioGraphFactory,
  TimelineAudioElementLike,
  TimelineAudioControllerLike,
} from './timelineAudioDriver';
export { useTimelineAudioDriver } from './useTimelineAudioDriver';
