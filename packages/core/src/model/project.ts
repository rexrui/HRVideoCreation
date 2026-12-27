/**
 * 文档态模型 schema v2（M1.5 多轨块模型；PRD M1.5 §B2.2；数据契约 §1）。
 * 只有文档态进 undo 历史与 DTO；会话态（SessionState）不进。
 *
 * v2 语义（2026-12-26 M1.5）：
 * - 顶层 music/caption 单例值对象删除，改为 musicBlocks/audioBlocks/captionBlocks
 *   三条块轨；块锚定绝对时间，主轨 ripple 不移动配乐/字幕块（linked 音频块除外）。
 * - 块 startMs≥0、durationMs≥MIN_BLOCK_DURATION_MS(200)；**提交时由命令层钳到
 *   totalMs**（块尾不超出视频总时长）；文档态校验（validation/blocks）拒绝越界块。
 *   例外：linked 音频块是片段的投影，其时长随片段（片段可短于 200ms）。
 * - audioDetached 不存字段：存在 linkedClipId===clip.id 的 audioBlock 即「已分离」。
 */
import { CAPTION_DEFAULT_POS_X, CAPTION_DEFAULT_POS_Y } from '@hrvs/constants';
import type { FxId, MusicId } from '@hrvs/constants';
import type { BlockId, ClipId, MediaId, ProjectId } from './ids';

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
  /** 原片音量 0..100 整数（v2；默认 100=DEFAULT_CLIP_VOLUME；配乐 35 语义不同）。 */
  readonly clipVolume: VolumeInteger;
  /** 原片静音（v2；分离音频 composite 置 true，删 linked 块 composite 置 false）。 */
  readonly clipMuted: boolean;
}

/** 0..100 整数音量（配乐默认 DEFAULT_VOLUME=35；片段原音/分离块默认 100）。 */
export type VolumeInteger = number;

/**
 * 块公共时间约束（PRD §B2.2）：整数毫秒、startMs≥0；
 * 用户命令提交时长 ≥MIN_BLOCK_DURATION_MS 且块尾钳到 totalMs（命令层钳制）。
 */
export interface TimedBlock {
  readonly id: BlockId;
  readonly startMs: number;
  readonly durationMs: number;
}

/** 配乐块：枚举合成乐（无 Blob）；同轨可多块、可重叠混音。 */
export interface MusicBlock extends TimedBlock {
  readonly kind: 'music';
  readonly musicId: MusicId;
  readonly volume: VolumeInteger;
}

/**
 * 分离音频块：引用视频素材同 mediaId（不复制 Blob）。
 * linkedClipId 非 null = 跟随片段投影（trim/reorder/split 联动）；
 * 用户独立移动/修剪后置 null（unlinked，PRD §B6.3）。
 * sourceStartMs/sourceEndMs 为源素材区间；时长 = sourceEnd−sourceStart = durationMs。
 */
export interface AudioBlock extends TimedBlock {
  readonly kind: 'audio';
  readonly mediaId: MediaId;
  readonly linkedClipId: ClipId | null;
  readonly sourceStartMs: number;
  readonly sourceEndMs: number;
  readonly volume: VolumeInteger;
  readonly muted: boolean;
}

/**
 * 字幕块：空 text 合法（轨道占位「双击编辑字幕」，画布不渲染 overlay）；
 * posX/posY 为块中心相对画框的归一化坐标 0..1（默认 0.5/0.78）。
 */
export interface CaptionBlock extends TimedBlock {
  readonly kind: 'caption';
  readonly text: string;
  readonly styleId: FxId | null;
  readonly posX: number;
  readonly posY: number;
}

export type Block = MusicBlock | AudioBlock | CaptionBlock;
export type BlockKind = Block['kind'];

export interface Project {
  readonly id: ProjectId;
  readonly name: string;
  readonly clips: readonly Clip[];
  readonly musicBlocks: readonly MusicBlock[];
  readonly audioBlocks: readonly AudioBlock[];
  readonly captionBlocks: readonly CaptionBlock[];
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

/** 新块缺省位置/时长（命令工厂与迁移共用的纯数据默认值）。 */
export const DEFAULT_CAPTION_POSITION = {
  posX: CAPTION_DEFAULT_POS_X,
  posY: CAPTION_DEFAULT_POS_Y,
} as const;
