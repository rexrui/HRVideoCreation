/**
 * 播放器适配层 seam（DEV3-01；ADR-0003 §2.5/§2.9，ADR-0006 §2.3）。
 *
 * 目录主权与装配边界（WBS DEV3-01 任务书）：features/player 只交付组件 +
 * 适配工厂，**不直接依赖 @hrvs/media、不碰 bootstrap/package.json**；
 * 生产组合根 DEV5-04 已在 apps/web/package.json 增加 `@hrvs/media` 依赖与
 * tsconfig references 后，把 media 的 DomVideoElementFactory 适配为本 seam：
 *
 * ```ts
 * import { DomVideoElementFactory } from '@hrvs/media';
 * import type { PlaybackVideoFactory } from './features/player';
 *
 * const mediaFactory = new DomVideoElementFactory();
 * const videoFactory: PlaybackVideoFactory = {
 *   create: () => mediaFactory.create() as unknown as PlaybackVideoElement,
 * };
 * ```
 *
 * 红线：
 * - 全应用唯一播放 `<video>` 由该工厂创建（media 包是全包唯一
 *   `document.createElement('video')` 收口处），features/player 不自行创建；
 * - 禁止 `URL.createObjectURL/revokeObjectURL`（ESLint 全仓禁，唯一收口在
 *   packages/media ObjectUrlRegistry），播放 URL 由 {@link PlayerSourceResolver}
 *   经 DEV4/DEV5 装配的 ObjectURL 注册表/恢复链路提供。
 */
import type { Clip } from '@hrvs/core';

/** 适配层订阅的 video 事件白名单；播放/暂停状态不从这些事件回写（F-1）。 */
export type PlayerVideoEventType = 'loadedmetadata' | 'ended' | 'error';

/**
 * 播放器所需的最小 video 结构面。真实 HTMLVideoElement 结构满足（经工厂类型
 * 放宽注入）；组件测试注入 happy-dom 真实 video + play/pause stub 或 scripted fake。
 */
export interface PlaybackVideoElement {
  src: string;
  /** 秒，source 源域；只允许适配层按 F-1 单向写入。 */
  currentTime: number;
  readonly paused: boolean;
  readonly ended: boolean;
  /** HTMLMediaElement.HAVE_METADATA=1；未就绪时 seek 挂起至 loadedmetadata。 */
  readonly readyState: number;
  readonly videoWidth: number;
  readonly videoHeight: number;
  preload: string;
  /** FR-M15-04①：片段原声音量（0–1），由 PlaybackController 按 clipVolume/100 写入。 */
  volume: number;
  muted: boolean;
  playsInline: boolean;
  play(): Promise<void> | void;
  pause(): void;
  load(): void;
  remove(): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  addEventListener(type: PlayerVideoEventType, listener: () => void): void;
  removeEventListener(type: PlayerVideoEventType, listener: () => void): void;
}

/** video 元素工厂 seam（生产 = @hrvs/media DomVideoElementFactory 适配）。 */
export interface PlaybackVideoFactory {
  create(): PlaybackVideoElement;
}

/**
 * 片段 → 可播放 ObjectURL（同步投影；ObjectURL 由 DEV4-01 引用计数注册表持有）。
 * 返回 null = 该片段当前无可播放源：kind='ai-placeholder'（无 Blob）或
 * IDB 资产缺失（DEV4-03 缺失占位/重导引导），播放器渲染占位且不派 play。
 */
export interface PlayerSourceResolver {
  resolveSource(clip: Clip): string | null;
}

/** rAF 驱动 seam：生产绑定 window.requestAnimationFrame；测试手动步进确定性驱动。 */
export interface RafDriver {
  request(callback: FrameRequestCallback): number;
  cancel(handle: number): void;
}

/**
 * FSM 派生状态向内核会话态的单向镜像口（R-P1-001/F-1）：
 * kernel 的 playing/playheadMs 是 PlaybackState 的派生投影，供时间轴播放头/
 * 外壳订阅；真实 EditorKernel 结构满足本接口，DEV5-04 直接传 kernel。
 */
export interface PlaybackKernelSink {
  setPlaying(playing: boolean): void;
  setPlayhead(globalMs: number): void;
}
