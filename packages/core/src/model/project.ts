/**
 * 文档态模型（数据契约 §1.1/§1.2/§1.5）。
 * 只有文档态进 undo 历史与 DTO；会话态（SessionState）不进。
 */
import type { FxId, MusicId } from '@hrvs/constants';
import type { ClipId, MediaId, ProjectId } from './ids';

export type ClipKind = 'video' | 'ai-placeholder';

/** 源素材时间轴上的裁剪区间（整数毫秒）。 */
export interface Trim {
  readonly sourceStartMs: number;
  readonly sourceEndMs: number;
}

/**
 * trimState 三态（契约 §5.2）：
 * untrimmed 用户从未裁剪（占位 [0,5000]）；confirmed 裁剪点已确认；
 * adjusted 探测 ready 引发过系统钳制/整段回退。
 */
export type TrimState = 'untrimmed' | 'confirmed' | 'adjusted';

export interface Clip {
  readonly id: ClipId;
  readonly kind: ClipKind;
  readonly name: string;
  readonly trim: Trim;
  /** kind='video' 非 null；ai-placeholder 恒 null。 */
  readonly mediaId: MediaId | null;
  /** kind='ai-placeholder' 非 null（trim 后空串用默认名）；video 恒 null。 */
  readonly aiPrompt: string | null;
  readonly trimState: TrimState;
  /** 探测钳制标记：随片段持久化；用户后续手动 trimClip 清除；Toast 是瞬态。 */
  readonly trimAdjustedByProbe: boolean;
}

export type VolumeInteger = number; // 0..100 整数，默认 DEFAULT_VOLUME=35

export interface MusicSelection {
  readonly musicId: MusicId | null;
  readonly volume: VolumeInteger;
}

/** 全片单条字幕（无时间区间，FR-11-6；空 text = 无字幕）。 */
export interface Caption {
  readonly text: string;
  readonly styleId: FxId | null;
}

export interface Project {
  readonly id: ProjectId;
  readonly name: string;
  readonly clips: readonly Clip[];
  readonly music: MusicSelection;
  readonly caption: Caption;
}

export interface MerchantInfo {
  readonly id: string;
  readonly name: string;
}

export type RatioId = '9:16' | '16:9' | '1:1' | 'source';

/** 会话态：不入历史、不持久化、不导出（ADR-0003 §2.2，FR-16-3）。 */
export interface SessionState {
  selectedClipId: ClipId | null;
  playheadMs: number;
  playing: boolean;
  /** [0.5, 4]，默认 1。 */
  zoom: number;
  ratio: RatioId;
  activeTab: string | null;
}
